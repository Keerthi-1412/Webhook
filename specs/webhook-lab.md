# Webhook Lab

## Requirements & Goals

### Product summary

Webhook Lab is a developer tool for **catching, inspecting, verifying, forwarding, retrying, and replaying HTTP webhooks**. Users get a public inbox URL, a delivery inspector UI, and controls to forward events to a local or remote target with retry + dead-letter behavior.

It is a resume/portfolio project: polish, clarity, and demonstrable systems thinking matter as much as feature count.

### Goals

1. Make webhook debugging obvious: see every inbound request, then replay it into an app under development.
2. Demonstrate production-shaped backend skills: ingestion, persistence, queue/retry, signature verification, observability.
3. Ship something demoable in under a minute (`docker compose up` or a hosted URL).
4. Keep scope tight enough to finish; prefer a sharp MVP over a half-built platform.

### Non-goals (v1)

- Multi-tenant SaaS billing, teams, SSO, or orgs
- Transform/mapping DSL for payloads
- Guaranteed exactly-once delivery to targets (document at-least-once + idempotency guidance instead)
- Full parity with Hookdeck/Svix commercial products
- AI features
- Mobile apps
- Capturing non-HTTP protocols

### Success metrics (qualitative)

- A stranger can create an endpoint, send a curl POST, see it in the UI, and replay it successfully using only the README.
- An interviewer can ask about signature verification, retries, and failure modes and the code/docs support a crisp answer.
- The public repo looks intentional: README, architecture notes, tests, CI.

### Primary users

- The portfolio visitor / hiring manager (demo path)
- A developer integrating Stripe/GitHub/generic webhooks locally

---

## Inputs, Outputs & Behavior

### Recommended stack (implement unless a hard blocker appears)

| Layer | Choice |
|---|---|
| Language | TypeScript (strict) |
| Monorepo | npm workspaces or pnpm workspaces |
| API | Hono or Fastify on Node 22+ |
| DB | SQLite via Drizzle ORM (local/demo default); schema should not block later Postgres |
| Queue | DB-backed job table + in-process worker loop for MVP (no Redis required to run) |
| UI | React + Vite |
| Validation | Zod |
| Auth (app UI/API) | Single shared `ADMIN_TOKEN` bearer/cookie for mutating UI routes (simple, honest for v1) |
| Ingest URLs | Unauthenticated by design (like real webhooks), optionally protected by provider signatures |
| Packaging | Docker + Docker Compose |
| Tests | Vitest; API integration tests against SQLite |
| CI | GitHub Actions: typecheck, test, build |

### High-level architecture

```
Provider / curl
      |  POST /in/:endpointKey
      v
  Ingest API  --verify optional signature-->  Persist Event
      |
      +--> enqueue DeliveryJob (if forwarding enabled)
                |
                v
           Worker loop
                |
                +--> POST target URL
                +--> record DeliveryAttempt
                +--> retry / dead-letter
      |
      v
  Inspector UI / REST API (admin auth)
```

### Domain model

#### Endpoint

A named inbox that owns a public key and optional forward settings.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | Internal PK |
| `key` | string | Public path segment, URL-safe, unique (e.g. `stripe-dev`) |
| `name` | string | Display name |
| `createdAt` | datetime | |
| `forwardUrl` | string \| null | Target URL for automatic forward; null = capture-only |
| `forwardEnabled` | boolean | Default false until user sets a target |
| `signingProvider` | enum: `none` \| `github` \| `stripe` | Default `none` |
| `signingSecret` | string \| null | Provider webhook secret; never returned in full via API after create (show last4 only) |
| `maxBodyBytes` | int | Default 1_048_576 (1 MiB) |
| `retryMaxAttempts` | int | Default 5 |
| `retryBaseDelayMs` | int | Default 1000 |
| `retryMaxDelayMs` | int | Default 60000 |

#### Event

One inbound HTTP request received by an endpoint.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `endpointId` | uuid | FK |
| `receivedAt` | datetime | |
| `method` | string | Expect POST primarily; still store actual method |
| `path` | string | Requested path |
| `headers` | JSON object | Lowercase keys; strip hop-by-hop if desired |
| `query` | JSON object | |
| `bodyRaw` | blob/text | Exact raw bytes/string used for signature verify |
| `bodyEncoding` | `utf8` \| `base64` | Use base64 if non-UTF8 |
| `contentType` | string \| null | |
| `sourceIp` | string \| null | |
| `signatureValid` | boolean \| null | null if provider is `none` |
| `signatureError` | string \| null | |
| `status` | enum: `received` \| `accepted` \| `rejected` | `rejected` if oversize/invalid signature when required |

#### DeliveryAttempt

One outbound POST (auto-forward or manual replay) for an event.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `eventId` | uuid | FK |
| `endpointId` | uuid | FK (denormalized for queries) |
| `kind` | enum: `auto` \| `replay` | |
| `attemptNumber` | int | Starts at 1 |
| `targetUrl` | string | |
| `requestHeaders` | JSON | Headers actually sent outbound |
| `startedAt` | datetime | |
| `finishedAt` | datetime \| null | |
| `responseStatus` | int \| null | |
| `responseBodyPreview` | string \| null | Truncate to ~4 KiB |
| `errorMessage` | string \| null | Network/TLS/timeout errors |
| `outcome` | enum: `success` \| `failed` \| `pending` | |
| `nextRetryAt` | datetime \| null | Set when scheduled for retry |
| `deadLetter` | boolean | True when retries exhausted |

#### DeliveryJob (queue row)

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `eventId` | uuid | |
| `endpointId` | uuid | |
| `kind` | `auto` \| `replay` |
| `targetUrl` | string | |
| `attemptNumber` | int | |
| `runAt` | datetime | When eligible |
| `lockedAt` | datetime \| null | Worker lease |
| `lockedBy` | string \| null | Worker id |
| `state` | enum: `queued` \| `running` \| `done` \| `dead` | |

### Public ingest behavior

`POST /in/:endpointKey` (also accept `PUT` if useful; document POST as primary)

**Input**

- Any headers/body a provider would send
- Optional query string (stored, not required)

**Processing**

1. Resolve endpoint by `key`. If missing → `404` JSON `{ error: "endpoint_not_found" }`.
2. If `Content-Length` / body size exceeds `maxBodyBytes` → store rejected event if feasible, else return `413` without body storage. Prefer: buffer with limit, reject oversize with `413`.
3. Persist raw body exactly as received.
4. If `signingProvider != none`, verify signature:
   - **GitHub**: `X-Hub-Signature-256` = `sha256=` + HMAC-SHA256(secret, rawBody)
   - **Stripe**: `Stripe-Signature` (`t=...,v1=...`) with tolerance window default 300s; compute `HMAC-SHA256(secret, $"{t}.{rawBody}")`
5. Invalid signature → persist event with `signatureValid=false`, `status=rejected`, return `401`/`400` (pick one, document it; prefer `401`).
6. Valid / none → `status=accepted`, return `200` quickly with `{ ok: true, eventId }`.
7. If `forwardEnabled && forwardUrl` → enqueue `DeliveryJob` kind `auto` with `runAt=now`.

**Output**

- Fast ack to the provider (do not wait on forward success)
- Event visible in UI/API immediately

### Admin API behavior (Bearer `ADMIN_TOKEN`)

All routes below require auth unless noted.

#### Endpoints

- `GET /api/endpoints` → list
- `POST /api/endpoints` → create `{ name, key?, forwardUrl?, signingProvider?, signingSecret?, retry* }`
  - If `key` omitted, generate a short random URL-safe key
  - Validate key: `^[a-z0-9-]{3,64}$`
- `GET /api/endpoints/:id` → detail (secret as `••••last4` only)
- `PATCH /api/endpoints/:id` → update forward settings / secrets / retry policy
- `DELETE /api/endpoints/:id` → delete endpoint and cascade events/attempts/jobs

#### Events

- `GET /api/endpoints/:id/events?cursor=&limit=` → newest first, paginated
- `GET /api/events/:eventId` → full event including body (cap display in UI; API may return full up to maxBodyBytes)
- `POST /api/events/:eventId/replay` → `{ targetUrl? }`
  - Default target = endpoint.forwardUrl; error if neither provided
  - Enqueue job kind `replay` attemptNumber=1

#### Deliveries

- `GET /api/events/:eventId/attempts` → timeline
- `GET /api/endpoints/:id/dead-letters` → attempts/events with `deadLetter=true`

#### Health

- `GET /healthz` → unauthenticated `{ ok: true }`

### Worker / retry behavior

1. Poll/claim due jobs (`state=queued AND runAt <= now`) with lease.
2. Build outbound request:
   - Method POST
   - Body = original `bodyRaw`
   - Content-Type from original when present
   - Forward a safe subset of original headers (exclude `host`, `content-length`, `connection`, encoding hop-by-hop)
   - Add `X-Webhook-Lab-Event-Id`, `X-Webhook-Lab-Attempt`, `X-Webhook-Lab-Kind`
   - Do **not** re-sign unless documenting a future feature; MVP forwards original signature headers as stored
3. Timeout default 10s.
4. Outcomes:
   - **2xx** → attempt `success`, job `done`
   - **408/429/5xx** or network error → `failed`, schedule retry if `attemptNumber < retryMaxAttempts`
   - **Other 4xx** → `failed`, **do not retry**, mark `deadLetter=true`, job `dead`
5. Retry delay: `min(retryMaxDelayMs, retryBaseDelayMs * 2^(attemptNumber-1))` with optional small jitter.
6. When attempts exhausted → `deadLetter=true`, job `state=dead`.

### UI behavior (pages)

1. **Home / Endpoints list**
   - Create endpoint form
   - Show inbox URL copy button: `{ORIGIN}/in/{key}`
2. **Endpoint detail**
   - Settings: forward URL toggle, signing provider + secret, retry knobs
   - Live-ish event list (poll every 2s is fine for MVP; SSE optional stretch)
3. **Event detail**
   - Headers, raw body, pretty JSON when content-type/json parse succeeds
   - Signature status badge
   - Attempt timeline
   - Replay button + optional override target URL
4. **Dead letters**
   - Filterable list with replay action

UI auth: prompt for admin token once, store in memory or localStorage (document XSS tradeoff; acceptable for local/dev portfolio tool).

### Configuration (env)

| Var | Required | Default | Purpose |
|---|---|---|---|
| `ADMIN_TOKEN` | yes in prod | `dev-admin-token` in compose | Protects admin API/UI mutations |
| `DATABASE_URL` | no | `file:./data/webhook-lab.sqlite` | SQLite path |
| `PORT` | no | `8787` | API port |
| `PUBLIC_ORIGIN` | no | `http://localhost:8787` | Used to display inbox URLs |
| `BODY_MAX_BYTES` | no | `1048576` | Global ceiling |
| `WORKER_ID` | no | random | Lease identity |
| `LOG_LEVEL` | no | `info` | |

### Repository layout (suggested)

```
apps/api/          # Hono/Fastify server + worker
apps/web/          # React UI
packages/shared/   # Zod schemas / shared types
specs/             # this document
docker-compose.yml
README.md
```

Serve UI as static files from API in production Docker image **or** compose with two services behind one proxy. Pick one and document it; prefer single compose service serving both for simplest demo.

---

## Edge Cases & Error Handling

### Ingest

- Unknown endpoint key → 404, no body stored
- Oversize body → 413; do not OOM; enforce streaming/limit
- Empty body → allowed; store empty
- Binary body → store as base64 encoding marker; UI shows hex/base64 preview
- Duplicate provider deliveries → store each as separate events (at-least-once from provider); do not dedupe in v1
- Clock skew for Stripe signatures outside tolerance → rejected
- Missing signature header when provider requires it → rejected
- Wrong secret → rejected, event still stored for debugging
- Extremely large header sets → cap stored header value lengths (e.g. 8 KiB per value)

### Forward / replay

- Invalid forward URL (non-http/https) → reject on save and on replay
- SSRF hardening (required for hosted demos):
  - Block localhost/link-local/private ranges **when `SSRF_PROTECT=true`** (default true in production image, false in local compose so users can forward to host apps)
  - Document how local forward works (`host.docker.internal` on Docker Desktop, or `SSRF_PROTECT=false`)
- Target connection refused → failed attempt + retry per policy
- Target TLS error → failed + retry
- Slow target → respect timeout; count as failed/retryable
- Replay of rejected (bad signature) events → allowed (user may still want payload), but UI warns
- Concurrent worker claims → lease/locking must prevent double-send best-effort; acknowledge rare duplicate under crash (at-least-once)

### Auth / security

- Missing/invalid admin token → 401
- Do not log signing secrets or admin token
- Redact signing secret in API responses
- CORS: allow the web origin only
- Rate limit ingest per endpoint lightly (e.g. 60 req/min) to protect demo deploys; return 429

### Data lifecycle

- Deleting endpoint cascades events, attempts, jobs
- Optional stretch: auto-purge events older than N days (not required for MVP)

### Failure modes to document in README

- At-least-once outbound delivery
- Why consumers should key off provider event IDs / `X-Webhook-Lab-Event-Id`
- Why signatures must be computed over raw body bytes

---

## Phased delivery plan (for implementers)

### Phase 0 — Scaffold

- Workspaces, TS config, lint, vitest, compose, CI
- README skeleton
- Healthcheck route

### Phase 1 — Capture MVP

- Endpoint CRUD (admin auth)
- Ingest + event persistence
- UI: list endpoints, create, view events, view event body/headers
- curl examples in README

### Phase 2 — Forward + retry

- Job table + worker
- Auto-forward when enabled
- Manual replay
- Attempt timeline UI
- Dead-letter view

### Phase 3 — Signatures + hardening

- GitHub + Stripe verification
- Body size limits, basic ingest rate limit
- SSRF protect flag
- Integration tests for signatures + retries

### Phase 4 — Polish for portfolio

- Architecture section + diagram in README
- Seed script / “Try it” script (`scripts/demo.sh` or `demo.ps1`)
- Dockerfile production image
- Screenshot(s) in `docs/`

Stop after Phase 3 functionally; Phase 4 before calling the project resume-ready.

---

## Acceptance Criteria

### Functional

- [x] Can create an endpoint via UI and receive a unique inbox URL
- [x] `curl -X POST "$URL/in/$KEY" -H "content-type: application/json" -d '{"hello":"world"}'` creates a visible event within 2s of refresh/poll
- [x] Event detail shows headers and exact JSON body
- [x] Enabling forward to a local test server delivers the body via POST
- [x] Failed 500 responses from target are retried with exponential backoff up to max attempts
- [x] Exhausted retries appear in dead-letter list
- [x] Manual replay enqueues a new delivery attempt
- [x] GitHub signature: valid request accepted; tampered body rejected and stored as rejected
- [x] Stripe signature: valid request accepted; expired timestamp rejected
- [x] Admin routes reject requests without `ADMIN_TOKEN`
- [x] Ingest still works without admin token
- [x] `GET /healthz` returns 200 without auth
- [x] Deleting an endpoint removes its events/attempts/jobs

### Quality

- [x] `npm test` (or pnpm) covers: signature helpers, retry delay math, ingest happy path, invalid signature path, retry scheduling
- [x] `npm run typecheck` and `npm run build` succeed in CI
- [x] Docker Compose brings up a usable stack with documented ports
- [x] README includes: quick start, architecture, env vars, curl demo, SSRF/local forward notes, resume one-liner
- [x] No secrets committed; `.env.example` provided
- [x] UI is usable on desktop width; no need for mobile polish

### Explicit out-of-scope checks (do not implement in v1)

- [x] No team accounts / OAuth
- [x] No payload transform rules
- [x] No AI features
- [x] No Postgres required for local demo

> Verified 2026-08-08: `npm run typecheck` / `npm test` (63) / `npm run build` green; live smoke for healthz, admin 401, create, ingest (no auth), exact bodyRaw, delete cascade. Signatures + retries covered by integration tests.

---

## Resume / README one-liner

> Webhook Lab — capture, verify, retry, and replay HTTP webhooks with a delivery inspector UI. TypeScript, SQLite, Docker.

### Suggested talking points

1. Ingest path is intentionally fast; forwarding is async via a job table.
2. Signature verification uses raw body bytes (GitHub SHA-256, Stripe `t.v1`).
3. Retry taxonomy: retry 5xx/network; dead-letter most 4xx; at-least-once outbound.
4. SSRF guardrail for hosted mode vs local forward ergonomics.

---

## Open decisions (defaults locked)

| Topic | Decision |
|---|---|
| Project name | `webhook-lab` |
| Package manager | pnpm if available, else npm workspaces |
| SQLite vs Postgres for MVP | SQLite |
| Queue | DB jobs table (no Redis) |
| Auth model | Single `ADMIN_TOKEN` |
| Providers in MVP | `none`, `github`, `stripe` |
| Live updates | HTTP polling every 2s (SSE later optional) |
