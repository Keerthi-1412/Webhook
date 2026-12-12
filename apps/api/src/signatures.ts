import { createHmac, timingSafeEqual } from "node:crypto";

export interface SignatureResult {
  valid: boolean;
  error: string | null;
}

// Constant-time compare of two hex strings.
function safeEqualHex(a: string, b: string): boolean {
  let bufA: Buffer;
  let bufB: Buffer;
  try {
    bufA = Buffer.from(a, "hex");
    bufB = Buffer.from(b, "hex");
  } catch {
    return false;
  }
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// GitHub: X-Hub-Signature-256 is "sha256=" + HMAC-SHA256(secret, rawBody).
export function verifyGithubSignature(
  secret: string,
  rawBody: Buffer,
  headerValue: string | undefined,
): SignatureResult {
  if (!headerValue) return { valid: false, error: "missing X-Hub-Signature-256 header" };
  const prefix = "sha256=";
  if (!headerValue.startsWith(prefix)) {
    return { valid: false, error: "malformed X-Hub-Signature-256 header" };
  }
  const provided = headerValue.slice(prefix.length);
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  if (!safeEqualHex(provided, expected)) return { valid: false, error: "signature mismatch" };
  return { valid: true, error: null };
}

const STRIPE_DEFAULT_TOLERANCE_SECONDS = 300;

// Stripe: Stripe-Signature is t=<unix seconds>,v1=<hex>; signed payload is `${t}.${rawBody}`.
export function verifyStripeSignature(
  secret: string,
  rawBody: Buffer,
  headerValue: string | undefined,
  toleranceSeconds = STRIPE_DEFAULT_TOLERANCE_SECONDS,
  nowMs: number = Date.now(),
): SignatureResult {
  if (!headerValue) return { valid: false, error: "missing Stripe-Signature header" };

  let timestamp: string | undefined;
  const v1Signatures: string[] = [];
  for (const token of headerValue.split(",")) {
    const eqIndex = token.indexOf("=");
    if (eqIndex === -1) continue;
    const key = token.slice(0, eqIndex).trim();
    const value = token.slice(eqIndex + 1).trim();
    if (key === "t") timestamp = value;
    else if (key === "v1") v1Signatures.push(value);
  }

  if (!timestamp || v1Signatures.length === 0) {
    return { valid: false, error: "malformed Stripe-Signature header" };
  }

  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds)) {
    return { valid: false, error: "malformed Stripe-Signature timestamp" };
  }

  const ageSeconds = (nowMs - timestampSeconds * 1000) / 1000;
  if (Math.abs(ageSeconds) > toleranceSeconds) {
    return { valid: false, error: "timestamp outside tolerance window" };
  }

  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), rawBody]);
  const expected = createHmac("sha256", secret).update(signedPayload).digest("hex");
  const matched = v1Signatures.some((sig) => safeEqualHex(sig, expected));
  if (!matched) return { valid: false, error: "signature mismatch" };

  return { valid: true, error: null };
}
