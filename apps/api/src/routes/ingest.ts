import { randomUUID } from "node:crypto";
import { getConnInfo } from "@hono/node-server/conninfo";
import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { AppConfig } from "../config.js";
import type { Db } from "../db/client.js";
import { endpoints, events } from "../db/schema.js";
import { verifyGithubSignature, verifyStripeSignature } from "../signatures.js";
import { enqueueDeliveryJob } from "../worker/enqueue.js";

const MAX_HEADER_VALUE_BYTES = 8 * 1024;
const RATE_LIMIT_MAX_PER_MINUTE = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;

// Headers about this hop only, so they are not stored or forwarded.
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

// Lowercases headers, drops hop ones and truncates huge values.
function captureHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of headers.entries()) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    out[lower] = value.length > MAX_HEADER_VALUE_BYTES ? value.slice(0, MAX_HEADER_VALUE_BYTES) : value;
  }
  return out;
}

// Flattens query params into a plain object.
function captureQuery(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) out[key] = value;
  return out;
}

// Stores the body as utf8 if it round-trips, otherwise base64.
function encodeBody(buf: Buffer): { bodyRaw: string; bodyEncoding: "utf8" | "base64" } {
  const utf8 = buf.toString("utf8");
  if (Buffer.compare(Buffer.from(utf8, "utf8"), buf) === 0) {
    return { bodyRaw: utf8, bodyEncoding: "utf8" };
  }
  return { bodyRaw: buf.toString("base64"), bodyEncoding: "base64" };
}

// Prefers X-Forwarded-For, falls back to the socket address.
function resolveSourceIp(c: Context): string | null {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  try {
    const info = getConnInfo(c);
    return info.remote.address ?? null;
  } catch {
    return null;
  }
}

// Reads the body up to `limit` bytes, returns null if it is larger.
async function readBodyWithLimit(request: Request, limit: number): Promise<Buffer | null> {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// Runs the provider-specific signature check.
function verifySignature(
  provider: string,
  secret: string | null,
  rawBody: Buffer,
  c: Context,
): { valid: boolean; error: string | null } {
  if (!secret) {
    return { valid: false, error: "endpoint has no signing secret configured" };
  }
  if (provider === "github") {
    return verifyGithubSignature(secret, rawBody, c.req.header("x-hub-signature-256"));
  }
  if (provider === "stripe") {
    return verifyStripeSignature(secret, rawBody, c.req.header("stripe-signature"));
  }
  return { valid: true, error: null };
}

// Public inbox routes, no auth needed.
export function ingestRoutes(db: Db, config: AppConfig) {
  const app = new Hono();
  // Scoped to this router instance so each app (and each test) starts with a clean window.
  const rateLimitState = new Map<string, { windowStart: number; count: number }>();

  // Fixed one-minute window per endpoint.
  function isRateLimited(endpointId: string): boolean {
    const now = Date.now();
    const state = rateLimitState.get(endpointId);
    if (!state || now - state.windowStart >= RATE_LIMIT_WINDOW_MS) {
      rateLimitState.set(endpointId, { windowStart: now, count: 1 });
      return false;
    }
    state.count += 1;
    return state.count > RATE_LIMIT_MAX_PER_MINUTE;
  }

  // Capture, verify, store and maybe queue a forward.
  async function handleIngest(c: Context) {
    const key = c.req.param("key");
    if (!key) return c.json({ error: "endpoint_not_found" }, 404);

    const endpoint = db.select().from(endpoints).where(eq(endpoints.key, key)).get();
    if (!endpoint) {
      return c.json({ error: "endpoint_not_found" }, 404);
    }

    if (isRateLimited(endpoint.id)) {
      return c.json({ error: "rate_limited" }, 429);
    }

    // Check Content-Length first, then enforce the limit while reading.
    const effectiveLimit = Math.min(endpoint.maxBodyBytes, config.bodyMaxBytes);
    const contentLengthHeader = c.req.header("content-length");
    if (contentLengthHeader && Number(contentLengthHeader) > effectiveLimit) {
      return c.json({ error: "payload_too_large" }, 413);
    }

    const buf = await readBodyWithLimit(c.req.raw, effectiveLimit);
    if (buf === null) {
      return c.json({ error: "payload_too_large" }, 413);
    }

    const { bodyRaw, bodyEncoding } = encodeBody(buf);
    const url = new URL(c.req.url);
    const id = randomUUID();

    let signatureValid: boolean | null = null;
    let signatureError: string | null = null;
    let status: "accepted" | "rejected" = "accepted";

    // Bad signatures are still stored so they can be debugged.
    if (endpoint.signingProvider !== "none") {
      const result = verifySignature(endpoint.signingProvider, endpoint.signingSecret, buf, c);
      signatureValid = result.valid;
      signatureError = result.error;
      status = result.valid ? "accepted" : "rejected";
    }

    db
      .insert(events)
      .values({
        id,
        endpointId: endpoint.id,
        receivedAt: new Date().toISOString(),
        method: c.req.method,
        path: url.pathname,
        headers: captureHeaders(c.req.raw.headers),
        query: captureQuery(url),
        bodyRaw,
        bodyEncoding,
        contentType: c.req.header("content-type") ?? null,
        sourceIp: resolveSourceIp(c),
        signatureValid,
        signatureError,
        status,
      })
      .run();

    // Forwarding happens later in the worker.
    if (status === "accepted" && endpoint.forwardEnabled && endpoint.forwardUrl) {
      enqueueDeliveryJob(db, {
        eventId: id,
        endpointId: endpoint.id,
        kind: "auto",
        targetUrl: endpoint.forwardUrl,
        attemptNumber: 1,
      });
    }

    if (status === "rejected") {
      return c.json({ ok: false, eventId: id, error: "invalid_signature" }, 401);
    }
    return c.json({ ok: true, eventId: id });
  }

  app.post("/:key", handleIngest);
  app.put("/:key", handleIngest);
  return app;
}
