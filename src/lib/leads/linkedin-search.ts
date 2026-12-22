import { normalizeLinkedinUrl, splitName, type LeadInput } from "./normalize";

export type SearchApi = "classic" | "sales_navigator" | "recruiter";

/** Profiles a sender may pull from search per day (Unipile's guidance for staying safe). */
export const SEARCH_DAILY: Record<SearchApi, number> = { classic: 1000, sales_navigator: 2500, recruiter: 2500 };

export const API_LABEL: Record<SearchApi, string> = {
  classic: "LinkedIn search",
  sales_navigator: "Sales Navigator",
  recruiter: "Recruiter",
};

/** Which LinkedIn product a pasted people-search URL belongs to; null if it isn't one. */
export function detectSearchApi(raw: string): SearchApi | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
  const p = u.pathname.toLowerCase();
  if (p.startsWith("/sales/search/people") || p.startsWith("/sales/lists/people")) return "sales_navigator";
  if (p.startsWith("/talent/")) return "recruiter";
  if (p.startsWith("/search/results/people")) return "classic";
  return null;
}

/** Which search API a sender's LinkedIn plan can run. */
export function senderSupports(provider: string | null, api: SearchApi) {
  if (api === "classic") return true;
  if (api === "sales_navigator") return provider === "linkedin_sales_nav";
  return provider === "linkedin_recruiter";
}

/** A people result as Unipile returns it; every field optional because shapes differ per product. */
export type SearchItem = {
  type?: string;
  id?: string;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  public_identifier?: string | null;
  public_profile_url?: string | null;
  profile_url?: string | null;
  headline?: string | null;
  location?: string | null;
  network_distance?: string | null;
  current_positions?: { company?: string | null; role?: string | null; company_id?: string | null }[] | null;
};

const clean = (v: string | null | undefined) => {
  const s = (v ?? "").replace(/\s+/g, " ").trim();
  return s.length ? s : null;
};

export function searchItemToLead(item: SearchItem): LeadInput | null {
  if (item.type && item.type !== "PEOPLE") return null;
  const linkedin_url =
    normalizeLinkedinUrl(item.public_profile_url) ??
    (item.public_identifier ? normalizeLinkedinUrl(`https://www.linkedin.com/in/${item.public_identifier}`) : null);
  const linkedin_provider_id = clean(item.id);
  if (!linkedin_url && !linkedin_provider_id) return null;

  const full = clean(item.name) ?? (clean([item.first_name, item.last_name].filter(Boolean).join(" ")));
  // "LinkedIn Member" is how out-of-network people show up: no usable name
  const full_name = full && full.toLowerCase() !== "linkedin member" ? full : null;
  const split = splitName(full_name);
  const pos = item.current_positions?.[0];

  const properties: Record<string, string> = {};
  if (item.network_distance) properties.network_distance = item.network_distance.replace("DISTANCE_", "");
  if (item.headline && pos?.role && item.headline !== pos.role) properties.headline = item.headline;

  return {
    full_name,
    first_name: clean(item.first_name) ?? split.first,
    last_name: clean(item.last_name) ?? split.last,
    title: clean(pos?.role) ?? clean(item.headline),
    email: null,
    linkedin_url,
    linkedin_provider_id,
    location: clean(item.location),
    company_name: clean(pos?.company),
    company_domain: null,
    properties,
  };
}
