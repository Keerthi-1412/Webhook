import { randomUUID } from "node:crypto";
import { createEndpointSchema, replayRequestSchema, updateEndpointSchema } from "@webhook-lab/shared";
import { and, desc, eq, lt, or } from "drizzle-orm";
import { Hono } from "hono";
import type { AppConfig } from "../config.js";
import type { Db } from "../db/client.js";
import { deliveryAttempts, endpoints, events } from "../db/schema.js";
import { generateEndpointKey } from "../key-gen.js";
import { adminAuth } from "../middleware/admin-auth.js";
import { toApiDeliveryAttempt, toApiEndpoint, toApiEvent, toApiEventSummary } from "../serialize.js";
import { isForwardTargetBlocked } from "../ssrf.js";
import { enqueueDeliveryJob } from "../worker/enqueue.js";

const DEFAULT_EVENTS_LIMIT = 25;
const MAX_EVENTS_LIMIT = 100;

// Pagination cursor is base64url of receivedAt|id.
function encodeCursor(receivedAt: string, id: string): string {
  return Buffer.from(`${receivedAt}|${id}`, "utf8").toString("base64url");
}

// Returns null for malformed cursors.
function decodeCursor(cursor: string): { receivedAt: string; id: string } | null {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const separatorIndex = decoded.lastIndexOf("|");
    if (separatorIndex === -1) return null;
    const receivedAt = decoded.slice(0, separatorIndex);
    const id = decoded.slice(separatorIndex + 1);
    if (!receivedAt || !id) return null;
    return { receivedAt, id };
  } catch {
    return null;
  }
}

// Retries a few times in case of a collision.
function generateUniqueKey(db: Db): string {
  for (let i = 0; i < 10; i++) {
    const candidate = generateEndpointKey();
    const existing = db.select().from(endpoints).where(eq(endpoints.key, candidate)).get();
    if (!existing) return candidate;
  }
  throw new Error("failed to generate a unique endpoint key");
}

// Admin REST API, everything needs the bearer token.
export function adminRoutes(db: Db, config: AppConfig) {
  const app = new Hono();
  app.use("*", adminAuth(config.adminToken));

  // --- Endpoints ---

  // List endpoints, newest first.
  app.get("/endpoints", (c) => {
    const rows = db.select().from(endpoints).orderBy(desc(endpoints.createdAt)).all();
    return c.json(rows.map(toApiEndpoint));
  });

  // Create an endpoint; a key is generated if none is given.
  app.post("/endpoints", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createEndpointSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }
    const input = parsed.data;

    if (config.ssrfProtect && input.forwardUrl && (await isForwardTargetBlocked(input.forwardUrl))) {
      return c.json({ error: "forward_url_blocked" }, 400);
    }

    if (input.key) {
      const existing = db.select().from(endpoints).where(eq(endpoints.key, input.key)).get();
      if (existing) return c.json({ error: "key_taken" }, 409);
    }
    const key = input.key ?? generateUniqueKey(db);

    const row = {
      id: randomUUID(),
      key,
      name: input.name,
      createdAt: new Date().toISOString(),
      forwardUrl: input.forwardUrl ?? null,
      forwardEnabled: input.forwardEnabled ?? false,
      signingProvider: input.signingProvider ?? ("none" as const),
      signingSecret: input.signingSecret ?? null,
      maxBodyBytes: input.maxBodyBytes ?? 1_048_576,
      retryMaxAttempts: input.retryMaxAttempts ?? 5,
      retryBaseDelayMs: input.retryBaseDelayMs ?? 1000,
      retryMaxDelayMs: input.retryMaxDelayMs ?? 60_000,
    };

    try {
      db.insert(endpoints).values(row).run();
    } catch {
      return c.json({ error: "key_taken" }, 409);
    }

    return c.json(toApiEndpoint(row), 201);
  });

  // Get one endpoint.
  app.get("/endpoints/:id", (c) => {
    const row = db.select().from(endpoints).where(eq(endpoints.id, c.req.param("id"))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json(toApiEndpoint(row));
  });

  // Update only the fields that were sent.
  app.patch("/endpoints/:id", async (c) => {
    const id = c.req.param("id");
    const existing = db.select().from(endpoints).where(eq(endpoints.id, id)).get();
    if (!existing) return c.json({ error: "not_found" }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = updateEndpointSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }
    const patch = parsed.data;

    if (config.ssrfProtect && patch.forwardUrl && (await isForwardTargetBlocked(patch.forwardUrl))) {
      return c.json({ error: "forward_url_blocked" }, 400);
    }

    db
      .update(endpoints)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.forwardUrl !== undefined ? { forwardUrl: patch.forwardUrl } : {}),
        ...(patch.forwardEnabled !== undefined ? { forwardEnabled: patch.forwardEnabled } : {}),
        ...(patch.signingProvider !== undefined ? { signingProvider: patch.signingProvider } : {}),
        ...(patch.signingSecret !== undefined ? { signingSecret: patch.signingSecret } : {}),
        ...(patch.maxBodyBytes !== undefined ? { maxBodyBytes: patch.maxBodyBytes } : {}),
        ...(patch.retryMaxAttempts !== undefined ? { retryMaxAttempts: patch.retryMaxAttempts } : {}),
        ...(patch.retryBaseDelayMs !== undefined ? { retryBaseDelayMs: patch.retryBaseDelayMs } : {}),
        ...(patch.retryMaxDelayMs !== undefined ? { retryMaxDelayMs: patch.retryMaxDelayMs } : {}),
      })
      .where(eq(endpoints.id, id))
      .run();

    const updated = db.select().from(endpoints).where(eq(endpoints.id, id)).get()!;
    return c.json(toApiEndpoint(updated));
  });

  // Delete an endpoint; its events and jobs cascade.
  app.delete("/endpoints/:id", (c) => {
    const id = c.req.param("id");
    const existing = db.select().from(endpoints).where(eq(endpoints.id, id)).get();
    if (!existing) return c.json({ error: "not_found" }, 404);
    db.delete(endpoints).where(eq(endpoints.id, id)).run();
    return c.json({ ok: true });
  });

  // --- Events ---

  // Paged event list, newest first.
  app.get("/endpoints/:id/events", (c) => {
    const endpointId = c.req.param("id");
    const endpoint = db.select().from(endpoints).where(eq(endpoints.id, endpointId)).get();
    if (!endpoint) return c.json({ error: "not_found" }, 404);

    const limitParam = Number(c.req.query("limit") ?? DEFAULT_EVENTS_LIMIT);
    const limit =
      Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, MAX_EVENTS_LIMIT) : DEFAULT_EVENTS_LIMIT;

    const cursorParam = c.req.query("cursor");
    const cursor = cursorParam ? decodeCursor(cursorParam) : null;
    if (cursorParam && !cursor) return c.json({ error: "invalid_cursor" }, 400);

    // Only rows older than the cursor.
    const whereClause = cursor
      ? and(
          eq(events.endpointId, endpointId),
          or(lt(events.receivedAt, cursor.receivedAt), and(eq(events.receivedAt, cursor.receivedAt), lt(events.id, cursor.id))),
        )
      : eq(events.endpointId, endpointId);

    const rows = db
      .select()
      .from(events)
      .where(whereClause)
      .orderBy(desc(events.receivedAt), desc(events.id))
      .limit(limit + 1)
      .all();

    // The extra row tells us if another page exists.
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.receivedAt, last.id) : null;

    return c.json({ events: page.map(toApiEventSummary), nextCursor });
  });

  // Full event with headers and body.
  app.get("/events/:eventId", (c) => {
    const row = db.select().from(events).where(eq(events.id, c.req.param("eventId"))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json(toApiEvent(row));
  });

  // --- Deliveries ---

  // Queue a replay to the forward URL or an override.
  app.post("/events/:eventId/replay", async (c) => {
    const eventId = c.req.param("eventId");
    const event = db.select().from(events).where(eq(events.id, eventId)).get();
    if (!event) return c.json({ error: "not_found" }, 404);
    const endpoint = db.select().from(endpoints).where(eq(endpoints.id, event.endpointId)).get()!;

    const body = await c.req.json().catch(() => ({}));
    const parsed = replayRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }

    const targetUrl = parsed.data.targetUrl ?? endpoint.forwardUrl;
    if (!targetUrl) {
      return c.json({ error: "no_target_url" }, 400);
    }

    if (config.ssrfProtect && (await isForwardTargetBlocked(targetUrl))) {
      return c.json({ error: "forward_url_blocked" }, 400);
    }

    const jobId = enqueueDeliveryJob(db, {
      eventId: event.id,
      endpointId: endpoint.id,
      kind: "replay",
      targetUrl,
      attemptNumber: 1,
    });

    return c.json({ ok: true, jobId }, 202);
  });

  // Delivery attempts for one event.
  app.get("/events/:eventId/attempts", (c) => {
    const eventId = c.req.param("eventId");
    const event = db.select().from(events).where(eq(events.id, eventId)).get();
    if (!event) return c.json({ error: "not_found" }, 404);

    const rows = db
      .select()
      .from(deliveryAttempts)
      .where(eq(deliveryAttempts.eventId, eventId))
      .orderBy(deliveryAttempts.startedAt)
      .all();

    return c.json(rows.map(toApiDeliveryAttempt));
  });

  // Attempts that gave up for good.
  app.get("/endpoints/:id/dead-letters", (c) => {
    const endpointId = c.req.param("id");
    const endpoint = db.select().from(endpoints).where(eq(endpoints.id, endpointId)).get();
    if (!endpoint) return c.json({ error: "not_found" }, 404);

    const rows = db
      .select()
      .from(deliveryAttempts)
      .where(and(eq(deliveryAttempts.endpointId, endpointId), eq(deliveryAttempts.deadLetter, true)))
      .orderBy(desc(deliveryAttempts.startedAt))
      .all();

    return c.json(rows.map(toApiDeliveryAttempt));
  });

  return app;
}
