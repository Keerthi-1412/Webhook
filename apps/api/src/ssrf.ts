import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

// Loopback, private, link-local and 0.x ranges.
function isPrivateOrLocalIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  const [a, b] = parts;
  if (a === undefined || b === undefined) return true;
  if (a === 127) return true; // loopback
  if (a === 10) return true; // private
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 169 && b === 254) return true; // link-local
  if (a === 0) return true; // "this network"
  return false;
}

// Loopback, link-local, unique local and v4-mapped addresses.
function isPrivateOrLocalIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1") return true; // loopback
  if (lower.startsWith("fe80:") || lower.startsWith("fe80::")) return true; // link-local
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // unique local fc00::/7
  const v4Mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (v4Mapped?.[1]) return isPrivateOrLocalIpv4(v4Mapped[1]);
  return false;
}

function isPrivateOrLocalIp(ip: string, family: number): boolean {
  return family === 4 ? isPrivateOrLocalIpv4(ip) : isPrivateOrLocalIpv6(ip);
}

// True if the target is local or private; resolves DNS so hostnames can't sneak past.
export async function isForwardTargetBlocked(targetUrl: string): Promise<boolean> {
  let hostname: string;
  try {
    hostname = new URL(targetUrl).hostname;
  } catch {
    return true;
  }

  if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;

  const literalFamily = isIP(hostname);
  if (literalFamily) {
    return isPrivateOrLocalIp(hostname, literalFamily);
  }

  try {
    const { address, family } = await lookup(hostname);
    return isPrivateOrLocalIp(address, family);
  } catch {
    return true; // unresolvable host: block rather than risk it
  }
}
