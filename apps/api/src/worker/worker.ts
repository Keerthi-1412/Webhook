import { randomUUID } from "node:crypto";
import { and, asc, eq, lte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { deliveryAttempts, deliveryJobs, endpoints, events } from "../db/schema.js";
import { isForwardTargetBlocked } from "../ssrf.js";
import { computeRetryDelayMs } from "./retry.js";

export type ProcessJobOptions = {
  // Re-check the target against SSRF rules before each delivery.
  ssrfProtect?: boolean;
};

const RESPONSE_PREVIEW_BYTES = 4 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 1000;
const BATCH_SIZE = 10;

type DeliveryJobRow = typeof deliveryJobs.$inferSelect;

// Claims due jobs; the state check in the UPDATE stops two workers taking the same job.
function claimDueJobs(db: Db, workerId: string, nowIso: string, limit = BATCH_SIZE): DeliveryJobRow[] {
  return db.transaction((tx) => {
    const due = tx
      .select()
      .from(deliveryJobs)
      .where(and(eq(deliveryJobs.state, "queued"), lte(deliveryJobs.runAt, nowIso)))
      .orderBy(asc(deliveryJobs.runAt))
      .limit(limit)
      .all();

    const claimed: DeliveryJobRow[] = [];
    for (const job of due) {
      const result = tx
        .update(deliveryJobs)
        .set({ state: "running", lockedAt: nowIso, lockedBy: workerId })
        .where(and(eq(deliveryJobs.id, job.id), eq(deliveryJobs.state, "queued")))
        .run();
      if (result.changes > 0) claimed.push(job);
    }
    return claimed;
  });
}

// Original headers plus our tracking headers.
function buildOutboundHeaders(
  eventHeaders: Record<string, string>,
  contentType: string | null,
  eventId: string,
  attemptNumber: number,
  kind: string,
): Record<string, string> {
  const headers: Record<string, string> = { ...eventHeaders };
  if (contentType && !headers["content-type"]) headers["content-type"] = contentType;
  headers["x-webhook-lab-event-id"] = eventId;
  headers["x-webhook-lab-attempt"] = String(attemptNumber);
  headers["x-webhook-lab-kind"] = kind;
  return headers;
}

// Turns the stored body back into bytes.
function decodeBody(bodyRaw: string, bodyEncoding: string): Buffer {
  return bodyEncoding === "base64" ? Buffer.from(bodyRaw, "base64") : Buffer.from(bodyRaw, "utf8");
}

// First 4 KB of the response body.
async function readPreview(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  return text.length > RESPONSE_PREVIEW_BYTES ? text.slice(0, RESPONSE_PREVIEW_BYTES) : text;
}

// Delivers one job, logs the attempt, then retries or dead-letters.
export async function processJob(
  db: Db,
  job: DeliveryJobRow,
  options: ProcessJobOptions = {},
): Promise<void> {
  const event = db.select().from(events).where(eq(events.id, job.eventId)).get();
  const endpoint = db.select().from(endpoints).where(eq(endpoints.id, job.endpointId)).get();

  // Event or endpoint was deleted, nothing to send.
  if (!event || !endpoint) {
    db.update(deliveryJobs).set({ state: "dead" }).where(eq(deliveryJobs.id, job.id)).run();
    return;
  }

  const attemptId = randomUUID();
  const startedAt = new Date().toISOString();
  const requestHeaders = buildOutboundHeaders(
    event.headers,
    event.contentType,
    event.id,
    job.attemptNumber,
    job.kind,
  );
  const body = decodeBody(event.bodyRaw, event.bodyEncoding);

  let outcome: "success" | "failed" = "failed";
  let responseStatus: number | null = null;
  let responseBodyPreview: string | null = null;
  let errorMessage: string | null = null;
  let retryEligible = false;

  if (options.ssrfProtect && (await isForwardTargetBlocked(job.targetUrl))) {
    errorMessage = "SSRF_PROTECT blocked target URL at delivery time";
    // Policy failure, never retried.
  } else {
    try {
      const res = await fetch(job.targetUrl, {
        method: "POST",
        headers: requestHeaders,
        body,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      responseStatus = res.status;
      responseBodyPreview = await readPreview(res);
      // 2xx is success; 408, 429 and 5xx retry; other codes dead-letter.
      if (res.status >= 200 && res.status < 300) {
        outcome = "success";
      } else if (res.status === 408 || res.status === 429 || res.status >= 500) {
        retryEligible = true;
      }
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
      retryEligible = true;
    }
  }

  const finishedAt = new Date().toISOString();
  const willRetry = outcome === "failed" && retryEligible && job.attemptNumber < endpoint.retryMaxAttempts;
  const deadLetter = outcome === "failed" && !willRetry;

  let nextRetryAt: string | null = null;
  if (willRetry) {
    const delayMs = computeRetryDelayMs(endpoint.retryBaseDelayMs, endpoint.retryMaxDelayMs, job.attemptNumber);
    nextRetryAt = new Date(Date.now() + delayMs).toISOString();
  }

  db
    .insert(deliveryAttempts)
    .values({
      id: attemptId,
      eventId: event.id,
      endpointId: endpoint.id,
      kind: job.kind,
      attemptNumber: job.attemptNumber,
      targetUrl: job.targetUrl,
      requestHeaders,
      startedAt,
      finishedAt,
      responseStatus,
      responseBodyPreview,
      errorMessage,
      outcome,
      nextRetryAt,
      deadLetter,
    })
    .run();

  if (outcome === "success") {
    db.update(deliveryJobs).set({ state: "done" }).where(eq(deliveryJobs.id, job.id)).run();
    return;
  }

  // A retry is a new job with the next attempt number.
  if (willRetry && nextRetryAt) {
    db
      .insert(deliveryJobs)
      .values({
        id: randomUUID(),
        eventId: event.id,
        endpointId: endpoint.id,
        kind: job.kind,
        targetUrl: job.targetUrl,
        attemptNumber: job.attemptNumber + 1,
        runAt: nextRetryAt,
        lockedAt: null,
        lockedBy: null,
        state: "queued",
      })
      .run();
    db.update(deliveryJobs).set({ state: "done" }).where(eq(deliveryJobs.id, job.id)).run();
  } else {
    db.update(deliveryJobs).set({ state: "dead" }).where(eq(deliveryJobs.id, job.id)).run();
  }
}

export interface Worker {
  start(): void;
  stop(): void;
  tick(): Promise<void>;
}

// Polls the job table every second.
export function createWorker(
  db: Db,
  workerId: string,
  options: ProcessJobOptions = {},
): Worker {
  let timer: ReturnType<typeof setInterval> | null = null;

  async function tick(): Promise<void> {
    const nowIso = new Date().toISOString();
    const claimed = claimDueJobs(db, workerId, nowIso);
    for (const job of claimed) {
      await processJob(db, job, options);
    }
  }

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => {
        tick().catch((err) => console.error("worker tick failed", err));
      }, POLL_INTERVAL_MS);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    tick,
  };
}
