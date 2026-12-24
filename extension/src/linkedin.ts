/** Pure helpers for reading LinkedIn pages. Shared by the content script and tests. */

export type PageProfile = {
  linkedin_url: string;
  full_name?: string | null;
  headline?: string | null;
  location?: string | null;
  company?: string | null;
};
export type PageKind = "profile" | "search" | "sales_search" | "other";

/** https://www.linkedin.com/in/<slug> for a profile link, else null. */
export function profileUrl(href: string, base = "https://www.linkedin.com"): string | null {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/in\/([^/?#]+)\/?/i);
  if (!m) return null;
  let slug = m[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    /* keep it */
  }
  return `https://www.linkedin.com/in/${encodeURIComponent(slug.toLowerCase())}`;
}

export function pageKind(url: string): PageKind {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "other";
  }
  const p = u.pathname.toLowerCase();
  if (p.startsWith("/sales/search/people") || p.startsWith("/sales/lists/people")) return "sales_search";
  if (p.startsWith("/search/results/people")) return "search";
  if (/^\/in\/[^/]+\/?$/.test(p)) return "profile";
  return "other";
}

/** The first non-empty line of some text, squashed. */
export function firstLine(text: string | null | undefined) {
  const line = (text ?? "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .find(Boolean);
  return line && line.length <= 120 ? line : null;
}

/** Finds the first string value under any `publicIdentifier` key (the voyager /me answer varies in shape). */
export function findPublicIdentifier(json: unknown, depth = 0): string | null {
  if (!json || typeof json !== "object" || depth > 6) return null;
  const o = json as Record<string, unknown>;
  if (typeof o.publicIdentifier === "string" && o.publicIdentifier) return o.publicIdentifier;
  for (const v of Object.values(o)) {
    const hit = findPublicIdentifier(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}
