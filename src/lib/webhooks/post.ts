import { request } from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { isPrivateAddress } from "./url";

export type PostResult = { status: number | null; body: string; error: string | null; ms: number };

/**
 * POSTs to a webhook URL. The address check runs inside the connection's own DNS lookup, so a
 * domain can't pass the check and then point somewhere private. Redirects aren't followed.
 */
export function postJson(url: string, headers: Record<string, string>, body: string, timeoutMs = 10_000): Promise<PostResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const done = (r: Omit<PostResult, "ms">) => resolve({ ...r, ms: Date.now() - started });
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return done({ status: null, body: "", error: "bad URL" });
    }
    if (u.protocol !== "https:") return done({ status: null, body: "", error: "only https" });
    // a literal IP never goes through the lookup below
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && isPrivateAddress(host)) return done({ status: null, body: "", error: "private address" });
    const req = request(
      u,
      {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "Outto-Webhooks/1", ...headers, "content-length": Buffer.byteLength(body) },
        timeout: timeoutMs,
        lookup: (host, opts, cb) =>
          dnsLookup(host, { ...opts, all: true }, (err, addrs) => {
            if (err) return cb(err, "", 4);
            const list = addrs as unknown as LookupAddress[];
            const bad = list.find((a) => isPrivateAddress(a.address));
            if (bad || !list.length) return cb(new Error("private address"), "", 4);
            if ((opts as { all?: boolean }).all) return (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
            cb(null, list[0].address, list[0].family);
          }),
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => {
          if (text.length < 2000) text += c;
        });
        res.on("end", () => done({ status: res.statusCode ?? null, body: text.slice(0, 1000), error: null }));
        res.on("error", (e) => done({ status: res.statusCode ?? null, body: text.slice(0, 1000), error: e.message }));
      },
    );
    req.on("timeout", () => req.destroy(new Error(`no answer in ${timeoutMs / 1000}s`)));
    req.on("error", (e) => done({ status: null, body: "", error: e.message }));
    req.end(body);
  });
}
