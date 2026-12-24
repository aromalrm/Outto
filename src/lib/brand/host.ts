/** Hosts that are Outto itself, not an organization's own domain. */
export function isAppHost(host: string, appUrl: string) {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  if (!h) return true;
  let app = "";
  try {
    app = new URL(appUrl).hostname.toLowerCase();
  } catch {}
  return h === app || h === "localhost" || h === "127.0.0.1" || h.endsWith(".vercel.app") || h.endsWith(".localhost");
}

/** A hostname an organization can add: lower-case, no scheme, path, port or trailing dot. */
export function normalizeHostname(input: string) {
  let h = input.trim().toLowerCase();
  h = h.replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  if (!/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)) return null;
  return h;
}

/** Text colour that reads on a filled accent: black on light colours, white on dark ones. */
export function inkOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return lum > 0.4 ? "#060606" : "#fefefe";
}
