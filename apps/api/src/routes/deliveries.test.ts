import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../db/client.js";
import { deliveryAttempts, deliveryJobs } from "../db/schema.js";
import { authHeaders, createTestApp, readJson } from "../test-helpers.js";
import { processJob } from "../worker/worker.js";

async function runDueJobs(db: Db) {
  const due = db.select().from(deliveryJobs).all();
  for (const job of due) {
    if (job.state === "queued" || job.state === "running") {
      await processJob(db, job);
    }
  }
}

describe("forward + retry", () => {
  let app: ReturnType<typeof createTestApp>["app"];
  let db: Db;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ({ app, db } = createTestApp());
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function createEndpoint(overrides: Record<string, unknown> = {}) {
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Forwarding test", key: "forward-test", ...overrides }),
    });
    return readJson(res);
  }

  it("auto-enqueues and delivers when forwarding is enabled", async () => {
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }));
    await createEndpoint({ forwardEnabled: true, forwardUrl: "http://target.example/hook" });

    const ingestRes = await app.request("/in/forward-test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
    const { eventId } = await readJson(ingestRes);

    await runDueJobs(db);

    const attemptsRes = await app.request(`/api/events/${eventId}/attempts`, { headers: authHeaders() });
    const attempts = await readJson(attemptsRes);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].outcome).toBe("success");
    expect(attempts[0].kind).toBe("auto");
  });

  it("does not enqueue when forwarding is disabled", async () => {
    await createEndpoint({ forwardEnabled: false });
    const ingestRes = await app.request("/in/forward-test", { method: "POST", body: "{}" });
    const { eventId } = await readJson(ingestRes);

    await runDueJobs(db);
    expect(fetchMock).not.toHaveBeenCalled();

    const attemptsRes = await app.request(`/api/events/${eventId}/attempts`, { headers: authHeaders() });
    expect(await readJson(attemptsRes)).toEqual([]);
  });

  it("replays an event to the endpoint's forward URL by default", async () => {
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }));
    await createEndpoint({ forwardEnabled: false, forwardUrl: "http://target.example/hook" });

    const ingestRes = await app.request("/in/forward-test", { method: "POST", body: "{}" });
    const { eventId } = await readJson(ingestRes);

    const replayRes = await app.request(`/api/events/${eventId}/replay`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({}),
    });
    expect(replayRes.status).toBe(202);

    await runDueJobs(db);

    const attemptsRes = await app.request(`/api/events/${eventId}/attempts`, { headers: authHeaders() });
    const attempts = await readJson(attemptsRes);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].kind).toBe("replay");
    expect(fetchMock).toHaveBeenCalledWith("http://target.example/hook", expect.anything());
  });

  it("replays to an explicit override target URL", async () => {
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }));
    await createEndpoint({ forwardEnabled: false });

    const ingestRes = await app.request("/in/forward-test", { method: "POST", body: "{}" });
    const { eventId } = await readJson(ingestRes);

    const replayRes = await app.request(`/api/events/${eventId}/replay`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ targetUrl: "http://override.example/hook" }),
    });
    expect(replayRes.status).toBe(202);

    await runDueJobs(db);
    expect(fetchMock).toHaveBeenCalledWith("http://override.example/hook", expect.anything());
  });

  it("errors when replaying without any target URL", async () => {
    await createEndpoint({ forwardEnabled: false });
    const ingestRes = await app.request("/in/forward-test", { method: "POST", body: "{}" });
    const { eventId } = await readJson(ingestRes);

    const replayRes = await app.request(`/api/events/${eventId}/replay`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({}),
    });
    expect(replayRes.status).toBe(400);
  });

  it("lists dead-lettered attempts for an endpoint", async () => {
    fetchMock.mockResolvedValue(new Response("bad request", { status: 400 }));
    const endpoint = await createEndpoint({ forwardEnabled: true, forwardUrl: "http://target.example/hook" });

    await app.request("/in/forward-test", { method: "POST", body: "{}" });
    await runDueJobs(db);

    const deadLettersRes = await app.request(`/api/endpoints/${endpoint.id}/dead-letters`, { headers: authHeaders() });
    const deadLetters = await readJson(deadLettersRes);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0].deadLetter).toBe(true);
  });

  it("retries a 500 up to retryMaxAttempts and then dead-letters", async () => {
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    const endpoint = await createEndpoint({
      forwardEnabled: true,
      forwardUrl: "http://target.example/hook",
      retryMaxAttempts: 2,
      retryBaseDelayMs: 1,
      retryMaxDelayMs: 5,
    });

    await app.request("/in/forward-test", { method: "POST", body: "{}" });

    // Two attempts are needed to exhaust retryMaxAttempts=2; force each retry job to be due now.
    for (let i = 0; i < 2; i++) {
      db.update(deliveryJobs).set({ runAt: new Date().toISOString() }).where(eq(deliveryJobs.endpointId, endpoint.id)).run();
      await runDueJobs(db);
    }

    expect(fetchMock).toHaveBeenCalledTimes(2);

    const deadLettersRes = await app.request(`/api/endpoints/${endpoint.id}/dead-letters`, { headers: authHeaders() });
    const deadLetters = await readJson(deadLettersRes);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0].attemptNumber).toBe(2);
  });

  it("cascades endpoint deletion to delivery attempts and jobs", async () => {
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    const endpoint = await createEndpoint({
      forwardEnabled: true,
      forwardUrl: "http://target.example/hook",
      retryMaxAttempts: 5,
    });

    await app.request("/in/forward-test", { method: "POST", body: "{}" });
    await runDueJobs(db);

    expect(db.select().from(deliveryAttempts).where(eq(deliveryAttempts.endpointId, endpoint.id)).all()).not.toHaveLength(0);
    expect(db.select().from(deliveryJobs).where(eq(deliveryJobs.endpointId, endpoint.id)).all()).not.toHaveLength(0);

    await app.request(`/api/endpoints/${endpoint.id}`, { method: "DELETE", headers: authHeaders() });

    expect(db.select().from(deliveryAttempts).where(eq(deliveryAttempts.endpointId, endpoint.id)).all()).toHaveLength(0);
    expect(db.select().from(deliveryJobs).where(eq(deliveryJobs.endpointId, endpoint.id)).all()).toHaveLength(0);
  });
});
