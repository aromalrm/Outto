import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { newSecret, sign, signedHeaders, verify } from "./sign";
import { isPrivateAddress, urlProblem } from "./url";
import { nextAttempt, WEBHOOK_EVENT_NAMES } from "./events";

describe("signing", () => {
  it("matches the Standard Webhooks construction", () => {
    const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
    const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
    const ts = 1614265330;
    const body = '{"test": 2432232314}';
    // the spec's published example
    expect(sign(secret, id, ts, body)).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
    const raw = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64");
    expect(sign(secret, id, ts, body)).toBe(`v1,${raw}`);
  });
  it("verifies its own headers and rejects tampering and old timestamps", () => {
    const secret = newSecret();
    const now = Date.now();
    const h = signedHeaders(secret, "evt_1", "{}", now);
    expect(verify(secret, h, "{}", 300, now)).toBe(true);
    expect(verify(secret, h, '{"x":1}', 300, now)).toBe(false);
    expect(verify(newSecret(), h, "{}", 300, now)).toBe(false);
    expect(verify(secret, h, "{}", 300, now + 600_000)).toBe(false);
  });
});

describe("addresses", () => {
  it("blocks private, loopback, link-local and metadata addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
    // IPv6 forms that carry a private IPv4 address, and site-local
    for (const ip of ["64:ff9b::a9fe:a9fe", "64:ff9b::169.254.169.254", "2002:7f00:1::", "::ffff:7f00:1", "::ffff:10.0.0.1", "::127.0.0.1", "fec0::1", "fe80::1%eth0"])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["64:ff9b::808:808", "2002:808:808::1", "::ffff:8.8.8.8", "2001:4860:4860::8888"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it("refuses URLs that aren't public https", async () => {
    expect(await urlProblem("http://example.com/hook")).toMatch(/https/);
    expect(await urlProblem("https://localhost/hook")).toMatch(/private/);
    expect(await urlProblem("https://127.0.0.1/hook")).toMatch(/private/);
    expect(await urlProblem("https://[::1]/hook")).toMatch(/private/);
    expect(await urlProblem("https://user:pw@example.com/")).toMatch(/password/);
    expect(await urlProblem("https://8.8.8.8:8443/")).toMatch(/port/);
    expect(await urlProblem("https://8.8.8.8/hook")).toBeNull();
  });
});

describe("retries", () => {
  it("retries at 1 min, 10 min, 1 h and 6 h, then gives up", () => {
    const t = 0;
    expect([1, 2, 3, 4].map((n) => nextAttempt(n, t)!.getTime())).toEqual([60_000, 600_000, 3_600_000, 21_600_000]);
    expect(nextAttempt(5, t)).toBeNull();
  });
  it("offers the events the database maps", () => {
    expect(WEBHOOK_EVENT_NAMES).toContain("invite.accepted");
    expect(new Set(WEBHOOK_EVENT_NAMES).size).toBe(WEBHOOK_EVENT_NAMES.length);
  });
});

describe("postJson", () => {
  it("never connects to a private address", async () => {
    const { postJson } = await import("./post");
    for (const url of ["https://localhost/x", "https://127.0.0.1/x", "https://[::1]/x", "https://169.254.169.254/latest", "https://10.0.0.5/x"]) {
      const r = await postJson(url, {}, "{}", 2000);
      expect(r.status, url).toBeNull();
      expect(r.error, url).toBe("private address");
    }
  });
});
