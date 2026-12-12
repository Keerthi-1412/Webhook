import { beforeEach, describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson } from "../test-helpers.js";

describe("endpoint CRUD", () => {
  let app: ReturnType<typeof createTestApp>["app"];

  beforeEach(() => {
    ({ app } = createTestApp());
  });

  it("creates an endpoint with a generated key when none is given", async () => {
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Stripe dev" }),
    });
    expect(res.status).toBe(201);
    const body = await readJson(res);
    expect(body.name).toBe("Stripe dev");
    expect(body.key).toMatch(/^[a-z0-9-]{3,64}$/);
    expect(body.signingSecret).toBeNull();
    expect(body.forwardEnabled).toBe(false);
  });

  it("creates an endpoint with an explicit key", async () => {
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "GitHub dev", key: "github-dev" }),
    });
    expect(res.status).toBe(201);
    expect((await readJson(res)).key).toBe("github-dev");
  });

  it("rejects a duplicate key with 409", async () => {
    await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "First", key: "dup-key" }),
    });
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Second", key: "dup-key" }),
    });
    expect(res.status).toBe(409);
  });

  it("rejects an invalid key with 400", async () => {
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Bad key", key: "AB" }),
    });
    expect(res.status).toBe(400);
  });

  it("redacts the signing secret to last4 and never echoes it in full", async () => {
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Secretive", signingProvider: "github", signingSecret: "supersecretvalue" }),
    });
    const body = await readJson(res);
    expect(body.signingSecret).toBe("••••alue");
  });

  it("lists, fetches, updates, and deletes an endpoint", async () => {
    const createRes = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Lifecycle" }),
    });
    const created = await readJson(createRes);

    const listRes = await app.request("/api/endpoints", { headers: authHeaders() });
    expect(await readJson(listRes)).toHaveLength(1);

    const getRes = await app.request(`/api/endpoints/${created.id}`, { headers: authHeaders() });
    expect(getRes.status).toBe(200);

    const patchRes = await app.request(`/api/endpoints/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ forwardUrl: "http://localhost:9000/hook", forwardEnabled: true }),
    });
    const patched = await readJson(patchRes);
    expect(patched.forwardUrl).toBe("http://localhost:9000/hook");
    expect(patched.forwardEnabled).toBe(true);

    const deleteRes = await app.request(`/api/endpoints/${created.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(deleteRes.status).toBe(200);

    const afterDelete = await app.request(`/api/endpoints/${created.id}`, { headers: authHeaders() });
    expect(afterDelete.status).toBe(404);
  });

  it("returns 404 for a non-existent endpoint", async () => {
    const res = await app.request("/api/endpoints/00000000-0000-0000-0000-000000000000", {
      headers: authHeaders(),
    });
    expect(res.status).toBe(404);
  });

  it("rejects a non-http(s) forwardUrl", async () => {
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Bad target", forwardUrl: "ftp://example.com" }),
    });
    expect(res.status).toBe(400);
  });

  it("cascades deletion to events", async () => {
    const createRes = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Cascade", key: "cascade-me" }),
    });
    const endpoint = await readJson(createRes);

    await app.request(`/in/${endpoint.key}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
    });

    const eventsBefore = await app.request(`/api/endpoints/${endpoint.id}/events`, { headers: authHeaders() });
    expect((await readJson(eventsBefore)).events).toHaveLength(1);

    await app.request(`/api/endpoints/${endpoint.id}`, { method: "DELETE", headers: authHeaders() });

    const eventsAfter = await app.request(`/api/endpoints/${endpoint.id}/events`, { headers: authHeaders() });
    expect(eventsAfter.status).toBe(404);
  });
});
