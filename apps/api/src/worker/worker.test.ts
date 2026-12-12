import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../db/client.js";
import { deliveryAttempts, deliveryJobs, endpoints, events } from "../db/schema.js";
import { createTestApp } from "../test-helpers.js";
import { processJob } from "./worker.js";

function insertEndpoint(db: Db, overrides: Partial<typeof endpoints.$inferInsert> = {}) {
  const row = {
    id: randomUUID(),
    key: `ep-${randomUUID().slice(0, 8)}`,
    name: "Test endpoint",
    createdAt: new Date().toISOString(),
    forwardUrl: "http://target.example/hook",
    forwardEnabled: true,
    signingProvider: "none" as const,
    signingSecret: null,
    maxBodyBytes: 1_048_576,
    retryMaxAttempts: 3,
    retryBaseDelayMs: 1000,
    retryMaxDelayMs: 60_000,
    ...overrides,
  };
  db.insert(endpoints).values(row).run();
  return row;
}

function insertEvent(db: Db, endpointId: string, overrides: Partial<typeof events.$inferInsert> = {}) {
  const row = {
    id: randomUUID(),
    endpointId,
    receivedAt: new Date().toISOString(),
    method: "POST",
    path: "/in/whatever",
    headers: { "content-type": "application/json" },
    query: {},
    bodyRaw: JSON.stringify({ hello: "world" }),
    bodyEncoding: "utf8" as const,
    contentType: "application/json",
    sourceIp: null,
    signatureValid: null,
    signatureError: null,
    status: "accepted" as const,
    ...overrides,
  };
  db.insert(events).values(row).run();
  return row;
}

function insertJob(
  db: Db,
  event: { id: string; endpointId: string },
  overrides: Partial<typeof deliveryJobs.$inferInsert> = {},
) {
  const row = {
    id: randomUUID(),
    eventId: event.id,
    endpointId: event.endpointId,
    kind: "auto" as const,
    targetUrl: "http://target.example/hook",
    attemptNumber: 1,
    runAt: new Date().toISOString(),
    lockedAt: null,
    lockedBy: null,
    state: "running" as const,
    ...overrides,
  };
  db.insert(deliveryJobs).values(row).run();
  return row;
}

describe("processJob", () => {
  let db: Db;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ({ db } = createTestApp());
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("marks the attempt and job successful on a 2xx response", async () => {
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }));
    const endpoint = insertEndpoint(db);
    const event = insertEvent(db, endpoint.id);
    const job = insertJob(db, event);

    await processJob(db, job);

    const attempts = db.select().from(deliveryAttempts).where(eq(deliveryAttempts.eventId, event.id)).all();
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.outcome).toBe("success");
    expect(attempts[0]!.responseStatus).toBe(200);
    expect(attempts[0]!.deadLetter).toBe(false);

    const updatedJob = db.select().from(deliveryJobs).where(eq(deliveryJobs.id, job.id)).get()!;
    expect(updatedJob.state).toBe("done");

    const [sentUrl, sentInit] = fetchMock.mock.calls[0]!;
    expect(sentUrl).toBe("http://target.example/hook");
    expect(sentInit.headers["x-webhook-lab-event-id"]).toBe(event.id);
    expect(sentInit.headers["x-webhook-lab-attempt"]).toBe("1");
    expect(sentInit.headers["x-webhook-lab-kind"]).toBe("auto");
  });

  it("schedules a retry with backoff on a 500 response", async () => {
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    const endpoint = insertEndpoint(db, { retryMaxAttempts: 5, retryBaseDelayMs: 1000, retryMaxDelayMs: 60_000 });
    const event = insertEvent(db, endpoint.id);
    const job = insertJob(db, event, { attemptNumber: 1 });

    await processJob(db, job);

    const attempts = db.select().from(deliveryAttempts).where(eq(deliveryAttempts.eventId, event.id)).all();
    expect(attempts[0]!.outcome).toBe("failed");
    expect(attempts[0]!.deadLetter).toBe(false);
    expect(attempts[0]!.nextRetryAt).toBeTruthy();

    const jobs = db.select().from(deliveryJobs).where(eq(deliveryJobs.eventId, event.id)).all();
    expect(jobs).toHaveLength(2);
    const original = jobs.find((j) => j.id === job.id)!;
    const retryJob = jobs.find((j) => j.id !== job.id)!;
    expect(original.state).toBe("done");
    expect(retryJob.state).toBe("queued");
    expect(retryJob.attemptNumber).toBe(2);
    expect(new Date(retryJob.runAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("dead-letters on a non-retryable 4xx without retrying", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 400 }));
    const endpoint = insertEndpoint(db, { retryMaxAttempts: 5 });
    const event = insertEvent(db, endpoint.id);
    const job = insertJob(db, event, { attemptNumber: 1 });

    await processJob(db, job);

    const attempts = db.select().from(deliveryAttempts).where(eq(deliveryAttempts.eventId, event.id)).all();
    expect(attempts[0]!.outcome).toBe("failed");
    expect(attempts[0]!.deadLetter).toBe(true);

    const jobs = db.select().from(deliveryJobs).where(eq(deliveryJobs.eventId, event.id)).all();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.state).toBe("dead");
  });

  it("treats a network error as retry-eligible", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const endpoint = insertEndpoint(db, { retryMaxAttempts: 3 });
    const event = insertEvent(db, endpoint.id);
    const job = insertJob(db, event, { attemptNumber: 1 });

    await processJob(db, job);

    const attempts = db.select().from(deliveryAttempts).where(eq(deliveryAttempts.eventId, event.id)).all();
    expect(attempts[0]!.outcome).toBe("failed");
    expect(attempts[0]!.errorMessage).toBe("ECONNREFUSED");
    expect(attempts[0]!.deadLetter).toBe(false);

    const jobs = db.select().from(deliveryJobs).where(eq(deliveryJobs.eventId, event.id)).all();
    expect(jobs).toHaveLength(2);
  });

  it("dead-letters once retryMaxAttempts is reached", async () => {
    fetchMock.mockResolvedValue(new Response("boom", { status: 503 }));
    const endpoint = insertEndpoint(db, { retryMaxAttempts: 2 });
    const event = insertEvent(db, endpoint.id);
    const job = insertJob(db, event, { attemptNumber: 2 });

    await processJob(db, job);

    const attempts = db.select().from(deliveryAttempts).where(eq(deliveryAttempts.eventId, event.id)).all();
    expect(attempts[0]!.deadLetter).toBe(true);

    const jobs = db.select().from(deliveryJobs).where(eq(deliveryJobs.eventId, event.id)).all();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.state).toBe("dead");
  });

  it("dead-letters without fetching when SSRF_PROTECT blocks the target at delivery", async () => {
    const endpoint = insertEndpoint(db, { retryMaxAttempts: 5 });
    const event = insertEvent(db, endpoint.id);
    const job = insertJob(db, event, { targetUrl: "http://127.0.0.1:3999/hook" });

    await processJob(db, job, { ssrfProtect: true });

    expect(fetchMock).not.toHaveBeenCalled();
    const attempts = db.select().from(deliveryAttempts).where(eq(deliveryAttempts.eventId, event.id)).all();
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.outcome).toBe("failed");
    expect(attempts[0]!.deadLetter).toBe(true);
    expect(attempts[0]!.errorMessage).toMatch(/SSRF_PROTECT/);

    const updatedJob = db.select().from(deliveryJobs).where(eq(deliveryJobs.id, job.id)).get()!;
    expect(updatedJob.state).toBe("dead");
  });
});
