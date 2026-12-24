import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Signatures follow the Standard Webhooks spec (standardwebhooks.com), so receivers can verify
 * with any of its libraries: HMAC-SHA256 over "<id>.<timestamp>.<body>", keyed with the base64 part
 * of the secret, sent as `webhook-signature: v1,<base64>`.
 */
export function newSecret() {
  return `whsec_${randomBytes(24).toString("base64")}`;
}

export function sign(secret: string, id: string, timestamp: number, body: string) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

export function signedHeaders(secret: string, id: string, body: string, now = Date.now()) {
  const ts = Math.floor(now / 1000);
  return { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": sign(secret, id, ts, body) };
}

/** For tests and for receivers written in TypeScript. */
export function verify(secret: string, headers: Record<string, string>, body: string, toleranceS = 300, now = Date.now()) {
  const ts = Number(headers["webhook-timestamp"]);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > toleranceS) return false;
  const want = Buffer.from(sign(secret, headers["webhook-id"], ts, body));
  return (headers["webhook-signature"] ?? "").split(" ").some((s) => {
    const got = Buffer.from(s);
    return got.length === want.length && timingSafeEqual(got, want);
  });
}
