import { createHash, randomBytes } from "node:crypto";

/** Pure helpers for API keys: `outto_sk_` + 32 random characters. Only the hash is stored. */
export const KEY_PREFIX = "outto_sk_";

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

export function newKey() {
  const key = KEY_PREFIX + randomBytes(24).toString("base64url");
  return { key, prefix: key.slice(0, KEY_PREFIX.length + 4), hash: hashKey(key) };
}

/** The key from `Authorization: Bearer …` (or `x-api-key`), if it looks like one of ours. */
export function keyFromHeaders(h: Headers) {
  const auth = h.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  const key = m?.[1] ?? h.get("x-api-key")?.trim() ?? "";
  return key.startsWith(KEY_PREFIX) && key.length >= KEY_PREFIX.length + 20 && key.length <= 100 ? key : null;
}
