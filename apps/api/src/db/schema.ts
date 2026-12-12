import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Webhook inboxes and their forwarding and signing settings.
export const endpoints = sqliteTable("endpoints", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  createdAt: text("created_at").notNull(),
  forwardUrl: text("forward_url"),
  forwardEnabled: integer("forward_enabled", { mode: "boolean" }).notNull().default(false),
  signingProvider: text("signing_provider").notNull().default("none"),
  signingSecret: text("signing_secret"),
  maxBodyBytes: integer("max_body_bytes").notNull().default(1_048_576),
  retryMaxAttempts: integer("retry_max_attempts").notNull().default(5),
  retryBaseDelayMs: integer("retry_base_delay_ms").notNull().default(1000),
  retryMaxDelayMs: integer("retry_max_delay_ms").notNull().default(60_000),
});

// Every request captured by an endpoint.
export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    endpointId: text("endpoint_id")
      .notNull()
      .references(() => endpoints.id, { onDelete: "cascade" }),
    receivedAt: text("received_at").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    headers: text("headers", { mode: "json" }).notNull().$type<Record<string, string>>(),
    query: text("query", { mode: "json" }).notNull().$type<Record<string, string>>(),
    bodyRaw: text("body_raw").notNull(),
    bodyEncoding: text("body_encoding").notNull(),
    contentType: text("content_type"),
    sourceIp: text("source_ip"),
    signatureValid: integer("signature_valid", { mode: "boolean" }),
    signatureError: text("signature_error"),
    status: text("status").notNull(),
  },
  (table) => [index("events_endpoint_received_idx").on(table.endpointId, table.receivedAt, table.id)],
);

// Log of every outbound delivery try.
export const deliveryAttempts = sqliteTable(
  "delivery_attempts",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    endpointId: text("endpoint_id")
      .notNull()
      .references(() => endpoints.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    attemptNumber: integer("attempt_number").notNull(),
    targetUrl: text("target_url").notNull(),
    requestHeaders: text("request_headers", { mode: "json" }).notNull().$type<Record<string, string>>(),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
    responseStatus: integer("response_status"),
    responseBodyPreview: text("response_body_preview"),
    errorMessage: text("error_message"),
    outcome: text("outcome").notNull(),
    nextRetryAt: text("next_retry_at"),
    deadLetter: integer("dead_letter", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    index("delivery_attempts_event_idx").on(table.eventId, table.attemptNumber),
    index("delivery_attempts_endpoint_dead_idx").on(table.endpointId, table.deadLetter),
  ],
);

// Queue table polled by the worker.
export const deliveryJobs = sqliteTable(
  "delivery_jobs",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    endpointId: text("endpoint_id")
      .notNull()
      .references(() => endpoints.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    targetUrl: text("target_url").notNull(),
    attemptNumber: integer("attempt_number").notNull(),
    runAt: text("run_at").notNull(),
    lockedAt: text("locked_at"),
    lockedBy: text("locked_by"),
    state: text("state").notNull().default("queued"),
  },
  (table) => [index("delivery_jobs_state_run_idx").on(table.state, table.runAt)],
);
