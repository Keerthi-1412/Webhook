import type { DeliveryAttempt, Endpoint, Event, EventSummary } from "@webhook-lab/shared";
import type { deliveryAttempts, endpoints, events } from "./db/schema.js";

type EndpointRow = typeof endpoints.$inferSelect;
type EventRow = typeof events.$inferSelect;
type DeliveryAttemptRow = typeof deliveryAttempts.$inferSelect;

// Keeps only the last 4 chars of a secret.
export function redactSecret(secret: string | null): string | null {
  if (!secret) return null;
  const last4 = secret.slice(-4);
  return `••••${last4}`;
}

// Converts DB rows into API response objects.
export function toApiEndpoint(row: EndpointRow): Endpoint {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    createdAt: row.createdAt,
    forwardUrl: row.forwardUrl,
    forwardEnabled: row.forwardEnabled,
    signingProvider: row.signingProvider as Endpoint["signingProvider"],
    signingSecret: redactSecret(row.signingSecret),
    maxBodyBytes: row.maxBodyBytes,
    retryMaxAttempts: row.retryMaxAttempts,
    retryBaseDelayMs: row.retryBaseDelayMs,
    retryMaxDelayMs: row.retryMaxDelayMs,
  };
}

export function toApiEvent(row: EventRow): Event {
  return {
    id: row.id,
    endpointId: row.endpointId,
    receivedAt: row.receivedAt,
    method: row.method,
    path: row.path,
    headers: row.headers,
    query: row.query,
    bodyRaw: row.bodyRaw,
    bodyEncoding: row.bodyEncoding as Event["bodyEncoding"],
    contentType: row.contentType,
    sourceIp: row.sourceIp,
    signatureValid: row.signatureValid,
    signatureError: row.signatureError,
    status: row.status as Event["status"],
  };
}

// Event without headers, query and body.
export function toApiEventSummary(row: EventRow): EventSummary {
  const { headers: _headers, query: _query, bodyRaw: _bodyRaw, ...rest } = toApiEvent(row);
  return rest;
}

export function toApiDeliveryAttempt(row: DeliveryAttemptRow): DeliveryAttempt {
  return {
    id: row.id,
    eventId: row.eventId,
    endpointId: row.endpointId,
    kind: row.kind as DeliveryAttempt["kind"],
    attemptNumber: row.attemptNumber,
    targetUrl: row.targetUrl,
    requestHeaders: row.requestHeaders,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    responseStatus: row.responseStatus,
    responseBodyPreview: row.responseBodyPreview,
    errorMessage: row.errorMessage,
    outcome: row.outcome as DeliveryAttempt["outcome"],
    nextRetryAt: row.nextRetryAt,
    deadLetter: row.deadLetter,
  };
}
