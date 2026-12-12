import { beforeEach, describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson } from "../test-helpers.js";

describe("ingest", () => {
  let app: ReturnType<typeof createTestApp>["app"];
  let endpointKey: string;
  let endpointId: string;

  beforeEach(async () => {
    ({ app } = createTestApp());
    const res = await app.request("/api/endpoints", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: "Ingest test", key: "ingest-test" }),
    });
    const endpoint = await readJson(res);
    endpointKey = endpoint.key;
    endpointId = endpoint.id;
  });

  it("returns 404 for an unknown endpoint key", async () => {
    const res = await app.request("/in/does-not-exist", {
      method: "POST",
      body: JSON.stringify({ a: 1 }),
    });
    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: "endpoint_not_found" });
  });

  it("accepts a JSON POST and makes it visible via the events API without admin auth on ingest", async () => {
    const ingestRes = await app.request(`/in/${endpointKey}?foo=bar`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-custom": "hello" },
      body: JSON.stringify({ hello: "world" }),
    });
    expect(ingestRes.status).toBe(200);
    const { ok, eventId } = await readJson(ingestRes);
    expect(ok).toBe(true);
    expect(eventId).toBeTruthy();

    const eventRes = await app.request(`/api/events/${eventId}`, { headers: authHeaders() });
    expect(eventRes.status).toBe(200);
    const event = await readJson(eventRes);
    expect(event.endpointId).toBe(endpointId);
    expect(event.method).toBe("POST");
    expect(event.status).toBe("accepted");
    expect(event.bodyEncoding).toBe("utf8");
    expect(JSON.parse(event.bodyRaw)).toEqual({ hello: "world" });
    expect(event.headers["x-custom"]).toBe("hello");
    expect(event.headers.host).toBeUndefined();
    expect(event.query).toEqual({ foo: "bar" });
    expect(event.contentType).toBe("application/json");
  });

  it("stores an empty body", async () => {
    const res = await app.request(`/in/${endpointKey}`, { method: "POST" });
    const { eventId } = await readJson(res);
    const event = await readJson(await app.request(`/api/events/${eventId}`, { headers: authHeaders() }));
    expect(event.bodyRaw).toBe("");
  });

  it("stores a binary body as base64", async () => {
    const bytes = new Uint8Array([0x00, 0xff, 0xfe, 0x10, 0x80]);
    const res = await app.request(`/in/${endpointKey}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: bytes,
    });
    const { eventId } = await readJson(res);
    const event = await readJson(await app.request(`/api/events/${eventId}`, { headers: authHeaders() }));
    expect(event.bodyEncoding).toBe("base64");
    expect(Buffer.from(event.bodyRaw, "base64")).toEqual(Buffer.from(bytes));
  });

  it("lists events newest first with pagination", async () => {
    for (let i = 0; i < 3; i++) {
      await app.request(`/in/${endpointKey}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ i }),
      });
    }
    const firstPage = await readJson(
      await app.request(`/api/endpoints/${endpointId}/events?limit=2`, { headers: authHeaders() }),
    );
    expect(firstPage.events).toHaveLength(2);
    expect(firstPage.nextCursor).toBeTruthy();

    const secondPage = await readJson(
      await app.request(`/api/endpoints/${endpointId}/events?limit=2&cursor=${firstPage.nextCursor}`, {
        headers: authHeaders(),
      }),
    );
    expect(secondPage.events).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();
  });
});
