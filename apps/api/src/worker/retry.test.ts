import { describe, expect, it } from "vitest";
import { computeRetryDelayMs } from "./retry.js";

describe("computeRetryDelayMs", () => {
  const noJitter = () => 0;

  it("follows base * 2^(attempt-1) below the cap", () => {
    expect(computeRetryDelayMs(1000, 60_000, 1, noJitter)).toBe(1000);
    expect(computeRetryDelayMs(1000, 60_000, 2, noJitter)).toBe(2000);
    expect(computeRetryDelayMs(1000, 60_000, 3, noJitter)).toBe(4000);
    expect(computeRetryDelayMs(1000, 60_000, 5, noJitter)).toBe(16_000);
  });

  it("clamps to retryMaxDelayMs once the exponential exceeds it", () => {
    expect(computeRetryDelayMs(1000, 5000, 10, noJitter)).toBe(5000);
  });

  it("never exceeds retryMaxDelayMs even with maximum jitter", () => {
    const maxJitter = () => 1;
    expect(computeRetryDelayMs(1000, 5000, 10, maxJitter)).toBeLessThanOrEqual(5000);
    expect(computeRetryDelayMs(1000, 60_000, 2, maxJitter)).toBeLessThanOrEqual(60_000);
  });

  it("adds up to 10% jitter on top of the base delay", () => {
    const maxJitter = () => 1;
    expect(computeRetryDelayMs(1000, 60_000, 1, maxJitter)).toBe(1100);
  });
});
