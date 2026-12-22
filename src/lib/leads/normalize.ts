/** Pure helpers that turn messy import data into canonical lead fields. */

export type RawLead = Record<string, string | null | undefined>;

export type LeadInput = {
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  email: string | null;
  linkedin_url: string | null;
  /** LinkedIn member id (ACo…/ACw…), when known; case-sensitive */
  linkedin_provider_id?: string | null;
  location: string | null;
  company_name: string | null;
  company_domain: string | null;
  properties: Record<string, string>;
};

const clean = (v: string | null | undefined) => {
  const s = (v ?? "").replace(/\s+/g, " ").trim();
  return s.length ? s : null;
};

/** Canonical LinkedIn profile URL: https://www.linkedin.com/in/<slug>. Returns null for non-profile URLs. */
export function normalizeLinkedinUrl(input: string | null | undefined): string | null {
  const raw = clean(input);
  if (!raw) return null;
  let s = raw;
  if (!/^https?:\/\//i.test(s)) s = "https://" + s.replace(/^\/+/, "");
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return null;
  const m = url.pathname.match(/^\/(in|pub)\/([^/?#]+)/i);
  if (!m) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[2]);
  } catch {
    slug = m[2];
  }
  slug = slug.trim().toLowerCase();
  if (!slug) return null;
  return `https://www.linkedin.com/in/${encodeURIComponent(slug)}`;
}

const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[a-z]{2,}$/i;

export function normalizeEmail(input: string | null | undefined): string | null {
  let s = clean(input);
  if (!s) return null;
  s = s.replace(/^mailto:/i, "");
  const angle = s.match(/<([^>]+)>/);
  if (angle) s = angle[1];
  s = s.trim().toLowerCase();
  return EMAIL_RE.test(s) ? s : null;
}

const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "icloud.com",
  "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "yandex.com", "zoho.com",
]);

/** Bare company domain from a website URL or a work email. Ignores free mail providers. */
export function normalizeDomain(input: string | null | undefined): string | null {
  let s = clean(input);
  if (!s) return null;
  if (s.includes("@")) s = s.split("@").pop()!;
  s = s.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#:]/)[0].toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) return null;
  if (FREE_MAIL.has(s)) return null;
  return s;
}

export function splitName(full: string | null): { first: string | null; last: string | null } {
  if (!full) return { first: null, last: null };
  const parts = full.split(" ").filter(Boolean);
  if (parts.length === 1) return { first: parts[0], last: null };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

/** Field keys a CSV column can map to. Anything else is kept as a custom property. */
export const LEAD_FIELDS = [
  "full_name",
  "first_name",
  "last_name",
  "title",
  "email",
  "linkedin_url",
  "location",
  "company_name",
  "company_domain",
] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];
export type Mapping = Record<string, LeadField | "property" | "ignore">;

const HEADER_GUESSES: Array<[RegExp, LeadField]> = [
  [/^(full ?name|name|contact( name)?|person)$/i, "full_name"],
  [/^first[ _-]?name|^given/i, "first_name"],
  [/^last[ _-]?name|^surname|^family/i, "last_name"],
  [/title|position|role|headline/i, "title"],
  [/e-?mail/i, "email"],
  [/linked ?in|profile ?url|li ?url/i, "linkedin_url"],
  [/location|city|country|region/i, "location"],
  [/website|domain|company ?url/i, "company_domain"],
  [/company|organi[sz]ation|account|employer/i, "company_name"],
];

/** Best-effort column mapping from CSV headers. Each lead field is used at most once. */
export function guessMapping(headers: string[]): Mapping {
  const used = new Set<LeadField>();
  const mapping: Mapping = {};
  for (const h of headers) {
    const hit = HEADER_GUESSES.find(([re, f]) => re.test(h.trim()) && !used.has(f));
    if (hit) {
      mapping[h] = hit[1];
      used.add(hit[1]);
    } else {
      mapping[h] = h.trim() ? "property" : "ignore";
    }
  }
  return mapping;
}

/** Applies a mapping to one CSV row. Returns null when the row has no usable identity. */
export function toLeadInput(row: RawLead, mapping: Mapping): LeadInput | null {
  const get = (f: LeadField) => {
    const col = Object.keys(mapping).find((k) => mapping[k] === f);
    return col ? clean(row[col]) : null;
  };
  const properties: Record<string, string> = {};
  for (const [col, target] of Object.entries(mapping)) {
    const v = clean(row[col]);
    if (target === "property" && v) properties[col.trim()] = v;
  }

  const email = normalizeEmail(get("email"));
  const linkedin_url = normalizeLinkedinUrl(get("linkedin_url"));
  let first = get("first_name");
  let last = get("last_name");
  let full = get("full_name") ?? (clean([first, last].filter(Boolean).join(" ")) || null);
  if (full && !first && !last) ({ first, last } = splitName(full));
  if (!full) full = null;

  if (!email && !linkedin_url) return null;

  return {
    full_name: full,
    first_name: first,
    last_name: last,
    title: get("title"),
    email,
    linkedin_url,
    location: get("location"),
    company_name: get("company_name"),
    company_domain: normalizeDomain(get("company_domain")) ?? normalizeDomain(email),
    properties,
  };
}
