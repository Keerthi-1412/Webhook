import { describe, expect, it } from "vitest";
import { isForwardTargetBlocked } from "./ssrf.js";

describe("isForwardTargetBlocked", () => {
  it("blocks localhost by hostname", async () => {
    expect(await isForwardTargetBlocked("http://localhost:3000/hook")).toBe(true);
  });

  it("blocks IPv4 loopback", async () => {
    expect(await isForwardTargetBlocked("http://127.0.0.1:3000/hook")).toBe(true);
  });

  it("blocks private IPv4 ranges", async () => {
    expect(await isForwardTargetBlocked("http://10.0.0.5/hook")).toBe(true);
    expect(await isForwardTargetBlocked("http://172.16.0.5/hook")).toBe(true);
    expect(await isForwardTargetBlocked("http://192.168.1.5/hook")).toBe(true);
  });

  it("blocks IPv4 link-local", async () => {
    expect(await isForwardTargetBlocked("http://169.254.1.1/hook")).toBe(true);
  });

  it("blocks IPv6 loopback", async () => {
    expect(await isForwardTargetBlocked("http://[::1]:3000/hook")).toBe(true);
  });

  it("allows a public IPv4 literal", async () => {
    expect(await isForwardTargetBlocked("http://93.184.216.34/hook")).toBe(false);
  });

  it("blocks a malformed URL", async () => {
    expect(await isForwardTargetBlocked("not a url")).toBe(true);
  });
});
