import { describe, expect, it } from "vitest";
import { createTestApp } from "./test-helpers.js";

describe("healthz", () => {
  it("returns 200 with ok:true and no auth", async () => {
    const { app } = createTestApp();
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("admin auth", () => {
  it("rejects requests without an admin token", async () => {
    const { app } = createTestApp();
    const res = await app.request("/api/endpoints");
    expect(res.status).toBe(401);
  });

  it("rejects requests with the wrong admin token", async () => {
    const { app } = createTestApp();
    const res = await app.request("/api/endpoints", {
      headers: { authorization: "Bearer wrong-token" },
    });
    expect(res.status).toBe(401);
  });
});
