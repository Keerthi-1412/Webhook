import type {
  CreateEndpointInput,
  DeliveryAttempt,
  Endpoint,
  Event,
  EventSummary,
  UpdateEndpointInput,
} from "@webhook-lab/shared";
import { getToken } from "./auth.js";

// Error that keeps the HTTP status.
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Called on any 401 so the app can ask for the token again.
let unauthorizedHandler: (() => void) | null = null;

export function onUnauthorized(handler: () => void): void {
  unauthorizedHandler = handler;
}

// Fetch wrapper that adds auth and throws ApiError on failure.
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (res.status === 401) {
    unauthorizedHandler?.();
  }

  if (!res.ok) {
    const body: unknown = await res.json().catch(() => ({}));
    const message =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : res.statusText;
    throw new ApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// One small wrapper per admin route.
export function listEndpoints(): Promise<Endpoint[]> {
  return request<Endpoint[]>("/api/endpoints");
}

export function createEndpoint(input: CreateEndpointInput): Promise<Endpoint> {
  return request<Endpoint>("/api/endpoints", { method: "POST", body: JSON.stringify(input) });
}

export function getEndpoint(id: string): Promise<Endpoint> {
  return request<Endpoint>(`/api/endpoints/${id}`);
}

export function updateEndpoint(id: string, patch: UpdateEndpointInput): Promise<Endpoint> {
  return request<Endpoint>(`/api/endpoints/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteEndpoint(id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(`/api/endpoints/${id}`, { method: "DELETE" });
}

export function listEvents(
  endpointId: string,
  opts: { cursor?: string | null; limit?: number } = {},
): Promise<{ events: EventSummary[]; nextCursor: string | null }> {
  const params = new URLSearchParams();
  if (opts.cursor) params.set("cursor", opts.cursor);
  if (opts.limit) params.set("limit", String(opts.limit));
  const qs = params.toString();
  return request(`/api/endpoints/${endpointId}/events${qs ? `?${qs}` : ""}`);
}

export function getEvent(eventId: string): Promise<Event> {
  return request<Event>(`/api/events/${eventId}`);
}

export function replayEvent(eventId: string, targetUrl?: string): Promise<{ ok: true; jobId: string }> {
  return request(`/api/events/${eventId}/replay`, {
    method: "POST",
    body: JSON.stringify(targetUrl ? { targetUrl } : {}),
  });
}

export function listAttempts(eventId: string): Promise<DeliveryAttempt[]> {
  return request(`/api/events/${eventId}/attempts`);
}

export function listDeadLetters(endpointId: string): Promise<DeliveryAttempt[]> {
  return request(`/api/endpoints/${endpointId}/dead-letters`);
}
