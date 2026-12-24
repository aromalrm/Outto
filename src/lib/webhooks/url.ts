import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Addresses a webhook may never reach: this machine, private networks, cloud metadata. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

/** Why a URL can't be a webhook endpoint, or null. Checks DNS too, so call it again before each send. */
export async function urlProblem(raw: string): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "That isn't a URL.";
  }
  if (u.protocol !== "https:") return "Use an https:// URL.";
  if (u.username || u.password) return "Leave the username and password out of the URL.";
  if (u.port && u.port !== "443") return "Use the standard https port.";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return "That address is private.";
  if (isIP(host)) return isPrivateAddress(host) ? "That address is private." : null;
  try {
    const addrs = await lookup(host, { all: true });
    if (!addrs.length) return "That domain doesn't resolve.";
    if (addrs.some((a) => isPrivateAddress(a.address))) return "That domain points at a private address.";
  } catch {
    return "That domain doesn't resolve.";
  }
  return null;
}
