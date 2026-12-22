import { describe, expect, it } from "vitest";
import { hashKey, keyFromHeaders, newKey, KEY_PREFIX } from "./keys";

describe("api keys", () => {
  it("makes keys that hash stably and show only a prefix", () => {
    const a = newKey();
    expect(a.key.startsWith(KEY_PREFIX)).toBe(true);
    expect(a.hash).toBe(hashKey(a.key));
    expect(a.key.startsWith(a.prefix)).toBe(true);
    expect(a.prefix.length).toBeLessThan(a.key.length - 20);
    expect(newKey().key).not.toBe(a.key);
  });
  it("reads the key from the request", () => {
    const { key } = newKey();
    expect(keyFromHeaders(new Headers({ authorization: `Bearer ${key}` }))).toBe(key);
    expect(keyFromHeaders(new Headers({ "x-api-key": key }))).toBe(key);
    expect(keyFromHeaders(new Headers({ authorization: "Bearer sk-other-123456789012345678901234" }))).toBeNull();
    expect(keyFromHeaders(new Headers())).toBeNull();
  });
});
