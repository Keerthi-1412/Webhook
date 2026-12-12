import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyGithubSignature, verifyStripeSignature } from "./signatures.js";

const SECRET = "whsec_test_secret";

describe("verifyGithubSignature", () => {
  it("accepts a correctly signed body", () => {
    const body = Buffer.from(JSON.stringify({ hello: "world" }));
    const sig = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
    expect(verifyGithubSignature(SECRET, body, sig)).toEqual({ valid: true, error: null });
  });

  it("rejects a tampered body", () => {
    const body = Buffer.from(JSON.stringify({ hello: "world" }));
    const sig = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
    const tampered = Buffer.from(JSON.stringify({ hello: "mallory" }));
    const result = verifyGithubSignature(SECRET, tampered, sig);
    expect(result.valid).toBe(false);
  });

  it("rejects a missing header", () => {
    const result = verifyGithubSignature(SECRET, Buffer.from("{}"), undefined);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/missing/i);
  });

  it("rejects a malformed header without the sha256= prefix", () => {
    const result = verifyGithubSignature(SECRET, Buffer.from("{}"), "deadbeef");
    expect(result.valid).toBe(false);
  });

  it("rejects the wrong secret", () => {
    const body = Buffer.from("{}");
    const sig = `sha256=${createHmac("sha256", "wrong-secret").update(body).digest("hex")}`;
    expect(verifyGithubSignature(SECRET, body, sig).valid).toBe(false);
  });
});

describe("verifyStripeSignature", () => {
  function sign(body: Buffer, timestamp: number, secret = SECRET) {
    const payload = Buffer.concat([Buffer.from(`${timestamp}.`), body]);
    return createHmac("sha256", secret).update(payload).digest("hex");
  }

  it("accepts a correctly signed body within the tolerance window", () => {
    const body = Buffer.from(JSON.stringify({ amount: 100 }));
    const now = Date.now();
    const t = Math.floor(now / 1000);
    const header = `t=${t},v1=${sign(body, t)}`;
    expect(verifyStripeSignature(SECRET, body, header, 300, now)).toEqual({ valid: true, error: null });
  });

  it("rejects an expired timestamp outside the tolerance window", () => {
    const body = Buffer.from("{}");
    const now = Date.now();
    const t = Math.floor(now / 1000) - 3600; // 1 hour old
    const header = `t=${t},v1=${sign(body, t)}`;
    const result = verifyStripeSignature(SECRET, body, header, 300, now);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/tolerance/i);
  });

  it("rejects a tampered body", () => {
    const body = Buffer.from("{}");
    const now = Date.now();
    const t = Math.floor(now / 1000);
    const header = `t=${t},v1=${sign(body, t)}`;
    const result = verifyStripeSignature(SECRET, Buffer.from('{"x":1}'), header, 300, now);
    expect(result.valid).toBe(false);
  });

  it("rejects a missing header", () => {
    expect(verifyStripeSignature(SECRET, Buffer.from("{}"), undefined).valid).toBe(false);
  });

  it("accepts when multiple v1 values are present and one matches", () => {
    const body = Buffer.from("{}");
    const now = Date.now();
    const t = Math.floor(now / 1000);
    const header = `t=${t},v1=deadbeef,v1=${sign(body, t)}`;
    expect(verifyStripeSignature(SECRET, body, header, 300, now).valid).toBe(true);
  });
});
