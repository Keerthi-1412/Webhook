import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson } from "../test-helpers.js";

const SECRET = "test-secret";

describe("ingest: signature verification", () => {
  let app: ReturnType<typeof createTestApp>["app"];

  beforeEach(() => {
    ({ app } = createTestApp());
  });

  async function createEndpoint(overrides: Record<string, unknown>) {
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Sig test", key: "sig-test", ...overrides }),
    });
    return readJson(res);
  }

  it("accepts a validly signed GitHub webhook", async () => {
    await createEndpoint({ signingProvider: "github", signingSecret: SECRET });
    const body = JSON.stringify({ hello: "world" });
    const sig = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;

    const res = await app.request("/in/sig-test", {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": sig },
      body,
    });
    expect(res.status).toBe(200);

    const { eventId } = await readJson(res);
    const event = await readJson(await app.request(`/api/events/${eventId}`, { headers: authHeaders() }));
    expect(event.signatureValid).toBe(true);
    expect(event.status).toBe("accepted");
  });

  it("rejects a tampered GitHub body and still stores the event", async () => {
    await createEndpoint({ signingProvider: "github", signingSecret: SECRET });
    const signedBody = JSON.stringify({ hello: "world" });
    const sig = `sha256=${createHmac("sha256", SECRET).update(signedBody).digest("hex")}`;

    const res = await app.request("/in/sig-test", {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": sig },
      body: JSON.stringify({ hello: "mallory" }),
    });
    expect(res.status).toBe(401);

    const { eventId } = await readJson(res);
    const event = await readJson(await app.request(`/api/events/${eventId}`, { headers: authHeaders() }));
    expect(event.signatureValid).toBe(false);
    expect(event.status).toBe("rejected");
  });

  it("accepts a validly signed Stripe webhook", async () => {
    await createEndpoint({ signingProvider: "stripe", signingSecret: SECRET });
    const body = JSON.stringify({ amount: 100 });
    const t = Math.floor(Date.now() / 1000);
    const payload = `${t}.${body}`;
    const v1 = createHmac("sha256", SECRET).update(payload).digest("hex");

    const res = await app.request("/in/sig-test", {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` },
      body,
    });
    expect(res.status).toBe(200);
    const { eventId } = await readJson(res);
    const event = await readJson(await app.request(`/api/events/${eventId}`, { headers: authHeaders() }));
    expect(event.signatureValid).toBe(true);
  });

  it("rejects an expired Stripe timestamp", async () => {
    await createEndpoint({ signingProvider: "stripe", signingSecret: SECRET });
    const body = JSON.stringify({ amount: 100 });
    const t = Math.floor(Date.now() / 1000) - 3600;
    const payload = `${t}.${body}`;
    const v1 = createHmac("sha256", SECRET).update(payload).digest("hex");

    const res = await app.request("/in/sig-test", {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` },
      body,
    });
    expect(res.status).toBe(401);
    const { eventId } = await readJson(res);
    const event = await readJson(await app.request(`/api/events/${eventId}`, { headers: authHeaders() }));
    expect(event.signatureError).toMatch(/tolerance/i);
  });

  it("rejects when the signature header is missing entirely", async () => {
    await createEndpoint({ signingProvider: "github", signingSecret: SECRET });
    const res = await app.request("/in/sig-test", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
});

describe("ingest: body size limit", () => {
  it("returns 413 and stores nothing when the body exceeds maxBodyBytes", async () => {
    const { app } = createTestApp();
    await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Small limit", key: "small-limit", maxBodyBytes: 10 }),
    });

    const res = await app.request("/in/small-limit", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "x".repeat(1000),
    });
    expect(res.status).toBe(413);

    const listRes = await app.request("/api/endpoints", { headers: authHeaders() });
    const [endpoint] = await readJson(listRes);
    const eventsRes = await app.request(`/api/endpoints/${endpoint.id}/events`, { headers: authHeaders() });
    expect((await readJson(eventsRes)).events).toHaveLength(0);
  });
});

describe("ingest: rate limiting", () => {
  it("returns 429 after exceeding 60 requests/minute for one endpoint", async () => {
    const { app } = createTestApp();
    await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Rate limit", key: "rate-limit" }),
    });

    let lastStatus = 200;
    for (let i = 0; i < 61; i++) {
      const res = await app.request("/in/rate-limit", { method: "POST", body: "{}" });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
