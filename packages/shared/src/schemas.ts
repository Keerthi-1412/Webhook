import { z } from "zod";

export const SIGNING_PROVIDERS = ["none", "github", "stripe"] as const;
export const signingProviderSchema = z.enum(SIGNING_PROVIDERS);
export type SigningProvider = (typeof SIGNING_PROVIDERS)[number];

export const EVENT_STATUSES = ["received", "accepted", "rejected"] as const;
export const eventStatusSchema = z.enum(EVENT_STATUSES);
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const BODY_ENCODINGS = ["utf8", "base64"] as const;
export const bodyEncodingSchema = z.enum(BODY_ENCODINGS);
export type BodyEncoding = (typeof BODY_ENCODINGS)[number];

// Keys end up in URLs so keep them simple.
export const endpointKeySchema = z
  .string()
  .regex(/^[a-z0-9-]{3,64}$/, "key must match ^[a-z0-9-]{3,64}$");

// Only http and https URLs are allowed as forward targets.
export const httpUrlSchema = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}, "must be a valid http:// or https:// URL");

// Endpoint as returned by the API.
export const endpointSchema = z.object({
  id: z.string().uuid(),
  key: endpointKeySchema,
  name: z.string().min(1),
  createdAt: z.string(),
  forwardUrl: z.string().nullable(),
  forwardEnabled: z.boolean(),
  signingProvider: signingProviderSchema,
  // Redacted, only the last 4 chars are shown.
  signingSecret: z.string().nullable(),
  maxBodyBytes: z.number().int().positive(),
  retryMaxAttempts: z.number().int().positive(),
  retryBaseDelayMs: z.number().int().positive(),
  retryMaxDelayMs: z.number().int().positive(),
});
export type Endpoint = z.infer<typeof endpointSchema>;

// Body for creating an endpoint.
export const createEndpointSchema = z.object({
  name: z.string().min(1).max(200),
  key: endpointKeySchema.optional(),
  forwardUrl: httpUrlSchema.optional().nullable(),
  forwardEnabled: z.boolean().optional(),
  signingProvider: signingProviderSchema.optional(),
  signingSecret: z.string().min(1).optional().nullable(),
  maxBodyBytes: z.number().int().positive().optional(),
  retryMaxAttempts: z.number().int().positive().optional(),
  retryBaseDelayMs: z.number().int().positive().optional(),
  retryMaxDelayMs: z.number().int().positive().optional(),
});
export type CreateEndpointInput = z.infer<typeof createEndpointSchema>;

// Same fields, all optional, key can't change.
export const updateEndpointSchema = createEndpointSchema.omit({ key: true }).partial();
export type UpdateEndpointInput = z.infer<typeof updateEndpointSchema>;

// A captured webhook request.
export const eventSchema = z.object({
  id: z.string().uuid(),
  endpointId: z.string().uuid(),
  receivedAt: z.string(),
  method: z.string(),
  path: z.string(),
  headers: z.record(z.string()),
  query: z.record(z.string()),
  bodyRaw: z.string(),
  bodyEncoding: bodyEncodingSchema,
  contentType: z.string().nullable(),
  sourceIp: z.string().nullable(),
  signatureValid: z.boolean().nullable(),
  signatureError: z.string().nullable(),
  status: eventStatusSchema,
});
export type Event = z.infer<typeof eventSchema>;

// Lighter event shape for list views.
export const eventSummarySchema = eventSchema.omit({ bodyRaw: true, headers: true, query: true });
export type EventSummary = z.infer<typeof eventSummarySchema>;

// Optional override target for a replay.
export const replayRequestSchema = z.object({
  targetUrl: httpUrlSchema.optional(),
});
export type ReplayRequest = z.infer<typeof replayRequestSchema>;

export const DELIVERY_KINDS = ["auto", "replay"] as const;
export const deliveryKindSchema = z.enum(DELIVERY_KINDS);
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

export const DELIVERY_OUTCOMES = ["success", "failed", "pending"] as const;
export const deliveryOutcomeSchema = z.enum(DELIVERY_OUTCOMES);
export type DeliveryOutcome = (typeof DELIVERY_OUTCOMES)[number];

// One outbound delivery try and its result.
export const deliveryAttemptSchema = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  endpointId: z.string().uuid(),
  kind: deliveryKindSchema,
  attemptNumber: z.number().int().positive(),
  targetUrl: z.string(),
  requestHeaders: z.record(z.string()),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  responseStatus: z.number().int().nullable(),
  responseBodyPreview: z.string().nullable(),
  errorMessage: z.string().nullable(),
  outcome: deliveryOutcomeSchema,
  nextRetryAt: z.string().nullable(),
  deadLetter: z.boolean(),
});
export type DeliveryAttempt = z.infer<typeof deliveryAttemptSchema>;
