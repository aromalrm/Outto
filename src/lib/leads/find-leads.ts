/**
 * Find Leads: a people search built from filters instead of a pasted URL. The same filters map
 * to LinkedIn's regular search or to Sales Navigator, whose body Unipile shapes differently
 * (include/exclude lists, plain-text titles, more filters).
 */
export type Picked = { id: string; name: string };

export type FindFilters = {
  keywords?: string;
  title?: string;
  locations?: Picked[];
  industries?: Picked[];
  /** 1st, 2nd or 3rd+ degree; empty means any */
  network?: (1 | 2 | 3)[];
  // Sales Navigator only
  seniority?: Seniority[];
  headcount?: Headcount[];
  postedRecently?: boolean;
  changedJobs?: boolean;
};

export const SENIORITY = {
  "owner/partner": "Owner / partner",
  cxo: "CXO",
  vice_president: "VP",
  director: "Director",
  experienced_manager: "Manager",
  senior: "Senior",
  entry_level: "Entry level",
} as const;
export type Seniority = keyof typeof SENIORITY;

export const HEADCOUNT = {
  "1-10": { min: 1, max: 10 },
  "11-50": { min: 11, max: 50 },
  "51-200": { min: 51, max: 200 },
  "201-500": { min: 201, max: 500 },
  "501-1000": { min: 501, max: 1000 },
  "1001-5000": { min: 1001, max: 5000 },
  "5001-10000": { min: 5001, max: 10000 },
  "10001+": { min: 10001 },
} as const;
export type Headcount = keyof typeof HEADCOUNT;

const text = (s: string | undefined, max = 200) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return t.length ? t : undefined;
};

/** True when nothing narrows the search: LinkedIn would return everyone. */
export function isEmpty(f: FindFilters) {
  return (
    !text(f.keywords) &&
    !text(f.title) &&
    !f.locations?.length &&
    !f.industries?.length &&
    !f.seniority?.length &&
    !f.headcount?.length &&
    !f.postedRecently &&
    !f.changedJobs
  );
}

/** The search body for Unipile, without `api` and `category` (the caller adds them). */
export function buildSearchParams(api: "classic" | "sales_navigator", f: FindFilters): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keywords = text(f.keywords);
  const title = text(f.title);
  const network = [...new Set(f.network ?? [])].filter((n) => n === 1 || n === 2 || n === 3).sort();
  const loc = (f.locations ?? []).slice(0, 10).map((l) => l.id);
  const ind = (f.industries ?? []).slice(0, 10).map((l) => l.id);
  if (keywords) out.keywords = keywords;

  if (api === "classic") {
    if (title) out.advanced_keywords = { title };
    if (loc.length) out.location = loc;
    if (ind.length) out.industry = ind;
    if (network.length) out.network_distance = network;
    return out;
  }

  if (title) out.role = { include: [title] };
  if (loc.length) out.location = { include: loc };
  if (ind.length) out.industry = { include: ind };
  if (network.length) out.network_distance = network;
  const seniority = (f.seniority ?? []).filter((s) => s in SENIORITY);
  if (seniority.length) out.seniority = { include: seniority };
  const headcount = (f.headcount ?? []).filter((h) => h in HEADCOUNT).map((h) => ({ ...HEADCOUNT[h] }));
  if (headcount.length) out.company_headcount = headcount;
  if (f.postedRecently) out.posted_on_linkedin = true;
  if (f.changedJobs) out.changed_jobs = true;
  return out;
}

/** The filter lookups each product uses: Sales Navigator takes regions, regular search locations. */
export function parameterType(api: "classic" | "sales_navigator", field: "location" | "industry") {
  if (field === "industry") return { type: "INDUSTRY" as const, service: api === "classic" ? ("CLASSIC" as const) : ("SALES_NAVIGATOR" as const) };
  return api === "classic" ? { type: "LOCATION" as const, service: "CLASSIC" as const } : { type: "REGION" as const, service: "SALES_NAVIGATOR" as const };
}

/** A short line naming the search, for the list's default name and its history. */
export function describe(f: FindFilters) {
  const parts = [text(f.title), text(f.keywords), f.locations?.map((l) => l.name).join(", "), f.industries?.map((l) => l.name).join(", ")].filter(Boolean);
  return (parts.join(" · ") || "Find Leads").slice(0, 80);
}
