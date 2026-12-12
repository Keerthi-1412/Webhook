import { describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson } from "../test-helpers.js";

describe("SSRF protection (SSRF_PROTECT=true)", () => {
  it("blocks creating an endpoint with a localhost forward URL", async () => {
    const { app } = createTestApp({ SSRF_PROTECT: "true" });
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Blocked", forwardUrl: "http://127.0.0.1:3000/hook" }),
    });
    expect(res.status).toBe(400);
    expect((await readJson(res)).error).toBe("forward_url_blocked");
  });

  it("blocks updating an endpoint to a private-range forward URL", async () => {
    const { app } = createTestApp({ SSRF_PROTECT: "true" });
    const createRes = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Ok for now", key: "ssrf-update" }),
    });
    const endpoint = await readJson(createRes);

    const patchRes = await app.request(`/api/endpoints/${endpoint.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ forwardUrl: "http://10.0.0.5/hook" }),
    });
    expect(patchRes.status).toBe(400);
  });

  it("blocks replaying to a blocked target URL", async () => {
    const { app } = createTestApp({ SSRF_PROTECT: "true" });
    const createRes = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Replay block", key: "ssrf-replay" }),
    });
    const endpoint = await readJson(createRes);

    const ingestRes = await app.request(`/in/${endpoint.key}`, { method: "POST", body: "{}" });
    const { eventId } = await readJson(ingestRes);

    const replayRes = await app.request(`/api/events/${eventId}/replay`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ targetUrl: "http://169.254.169.254/latest/meta-data" }),
    });
    expect(replayRes.status).toBe(400);
  });
});

describe("SSRF protection disabled (default local dev)", () => {
  it("allows a localhost forward URL when SSRF_PROTECT is false", async () => {
    const { app } = createTestApp({ SSRF_PROTECT: "false" });
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Local dev", forwardUrl: "http://localhost:3000/hook" }),
    });
    expect(res.status).toBe(201);
  });
});
