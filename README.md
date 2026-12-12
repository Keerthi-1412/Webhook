# Webhook Lab

Webhook Lab is a small tool for catching webhooks, looking at what was actually sent, checking signatures, and forwarding them on to another service with retries. If a delivery keeps failing it ends up in a dead letter list, and you can replay any event later from the UI.

I built it because debugging webhooks is usually painful. The provider fires a request once, your local server is down or returns an error, and the payload is gone. With this you get an inbox URL that keeps everything, and you can resend it as many times as you want.

It is written in TypeScript. The backend is Hono on Node with SQLite (through Drizzle), and the UI is a small React app built with Vite.

## Running it

The easiest way is Docker:

```bash
docker compose up --build
```

Then open http://localhost:8787. The admin token in the compose file is dev-admin-token.

If you would rather run it without Docker:

```bash
npm install
npm run dev:api
npm run dev:web
```

The API runs on port 8787 and the UI dev server on port 5173. The dev server proxies API calls to the backend, so you only need to open the UI.

## How it works

A provider (or curl) sends a request to /in/your-key. The server reads the raw body, checks the signature if the endpoint has one set up, and saves the event to the database. If forwarding is turned on for that endpoint, it also adds a row to a jobs table and replies to the sender straight away.

A worker loop runs inside the same process and checks the jobs table every second. It picks up jobs that are due, sends them to the target URL, and logs every attempt. Failed deliveries get retried with exponential backoff. Once the retries run out, or the target returns an error that retrying won't fix, the attempt is marked as a dead letter.

I used a plain database table as the queue instead of Redis because it keeps the setup to a single service and a single file. When a job is claimed, the update only succeeds if the job is still queued, so two workers can't pick up the same job.

The UI checks the API every two seconds for new data. It has no router; it just keeps track of which page you are on. Validation schemas live in packages/shared and are used by both the API and the UI so the types stay in sync.

The repo is split up like this:

```
apps/api          API server and delivery worker
apps/web          React UI
packages/shared   Zod schemas shared by both
specs             the original design spec
scripts           demo scripts
```

## Screenshots

Endpoints list

![Endpoints list](docs/endpoints-list.jpg)

Event detail

![Event detail](docs/event-detail.jpg)

Dead letters

![Dead letters](docs/dead-letters.jpg)

## Trying it out

There are two demo scripts that create an endpoint, send a test webhook and print where to look at it. Start the app first, then run one of these from the repo root:

```powershell
.\scripts\demo.ps1
```

```bash
./scripts/demo.sh
```

You can also do it by hand. First create an endpoint:

```bash
curl -X POST http://localhost:8787/api/endpoints \
  -H "authorization: Bearer dev-admin-token" \
  -H "content-type: application/json" \
  -d '{"name": "My test endpoint", "key": "my-test"}'
```

Then send it something:

```bash
curl -X POST http://localhost:8787/in/my-test \
  -H "content-type: application/json" \
  -d '{"hello": "world"}'
```

The inbox URL does not need a token, the same way a real provider webhook URL doesn't. The event should show up in the UI within a couple of seconds. You can also fetch it through the API:

```bash
curl http://localhost:8787/api/endpoints/ENDPOINT_ID/events \
  -H "authorization: Bearer dev-admin-token"
```

## Signature checks

An endpoint can be set to verify GitHub or Stripe signatures. You pick the provider and give it the signing secret. The check always runs on the raw request bytes, not on parsed and re-serialized JSON, because that is what the providers actually sign.

For GitHub it compares the X-Hub-Signature-256 header with an HMAC SHA256 of the body. For Stripe it reads the timestamp and signature from the Stripe-Signature header, signs the timestamp joined to the body, and rejects anything older than five minutes.

If the signature is wrong or missing, the event is still saved with the status rejected so you can see what came in, and the sender gets a 401.

## Retries and replay

Forwarding is asynchronous, so the sender gets a response right away no matter how slow the target is.

Server errors, 408, 429 and network failures are retried. The delay doubles each time, starting from the endpoint's base delay, with a little random jitter and an upper limit. Other 4xx responses go straight to dead letters, since sending the same bad request again won't help.

Delivery is at least once. If the process dies right after a successful send but before the job is marked done, the event can be sent again. Every forwarded request carries an X-Webhook-Lab-Event-Id header, so the receiving side can ignore duplicates.

Any event can be replayed from the event page or the dead letters page, either to the endpoint's forward URL or to a different URL you type in.

## Forwarding to local services

Since forward URLs can point anywhere, there is an SSRF_PROTECT setting that blocks localhost and private network addresses. It also resolves hostnames, so a public-looking name that points to a private IP is caught as well. It is on in the production image and off in the local compose setup, so you can forward to something running on your own machine.

When the app runs in Docker and your target runs on your host, use http://host.docker.internal:PORT as the forward URL. That works out of the box on Docker Desktop. On Linux you need to add host.docker.internal:host-gateway as an extra host, or use the machine's LAN IP.

## Configuration

All settings come from environment variables. .env.example has the full list with notes.

```
ADMIN_TOKEN      token for the admin API and UI (dev-admin-token in compose)
DATABASE_URL     SQLite file, default file:./data/webhook-lab.sqlite
PORT             default 8787
PUBLIC_ORIGIN    used for inbox URLs and CORS, default http://localhost:8787
BODY_MAX_BYTES   largest body accepted on ingest, default 1048576
WORKER_ID        name the worker uses when claiming jobs, random by default
LOG_LEVEL        debug, info, warn or error
SSRF_PROTECT     true in the production image, false in local compose
```

## Scripts

```
npm run typecheck   type check every workspace
npm test            run the tests
npm run build       build everything
npm run lint        run eslint
```
