import { normalizeDomain, normalizeEmail, normalizeLinkedinUrl } from "./normalize";

/** Subset of an Apollo people/match result that Outto uses. */
export type ApolloPerson = {
  id?: string;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  title?: string | null;
  email?: string | null;
  email_status?: string | null; // verified | guessed | unavailable | bounced | pending_manual_fulfillment
  linkedin_url?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  time_zone?: string | null;
  organization?: {
    name?: string | null;
    primary_domain?: string | null;
    website_url?: string | null;
    linkedin_url?: string | null;
    industry?: string | null;
    estimated_num_employees?: number | null;
    latest_funding_stage?: string | null;
    total_funding_printed?: string | null;
  } | null;
};

export type LeadPatch = {
  email: string | null;
  email_status: string | null;
  title: string | null;
  linkedin_url: string | null;
  location: string | null;
  timezone: string | null;
  apollo_id: string | null;
};

export type CompanyPatch = {
  domain: string | null;
  name: string | null;
  linkedin_url: string | null;
  industry: string | null;
  size: string | null;
  funding: string | null;
};

const EMAIL_STATUS: Record<string, string> = { verified: "verified", guessed: "guessed", bounced: "invalid", unavailable: "unknown" };

export function sizeBand(n: number | null | undefined): string | null {
  if (!n || n < 1) return null;
  const bands = [10, 50, 200, 500, 1000, 5000, 10000];
  let lo = 1;
  for (const hi of bands) {
    if (n <= hi) return `${lo}-${hi}`;
    lo = hi + 1;
  }
  return "10001+";
}

export function apolloToPatch(p: ApolloPerson): { lead: LeadPatch; company: CompanyPatch | null } {
  const status = p.email_status ? (EMAIL_STATUS[p.email_status] ?? "unknown") : null;
  const email = status === "invalid" ? null : normalizeEmail(p.email);
  const o = p.organization;
  const domain = normalizeDomain(o?.primary_domain ?? o?.website_url ?? null);
  const funding = [o?.latest_funding_stage, o?.total_funding_printed].filter(Boolean).join(", ") || null;
  return {
    lead: {
      email,
      email_status: email ? status : null,
      title: p.title?.trim() || null,
      linkedin_url: normalizeLinkedinUrl(p.linkedin_url),
      location: [p.city, p.state, p.country].filter(Boolean).join(", ") || null,
      timezone: p.time_zone ?? null,
      apollo_id: p.id ?? null,
    },
    company: o
      ? {
          domain,
          name: o.name?.trim() || null,
          linkedin_url: o.linkedin_url ?? null,
          industry: o.industry ?? null,
          size: sizeBand(o.estimated_num_employees),
          funding,
        }
      : null,
  };
}

/** HubSpot lifecycle stages that mean "don't cold-pitch this person". */
export function hubspotSuppressionReason(lifecycle: string | null | undefined): "existing_customer" | "open_deal" | null {
  const s = (lifecycle ?? "").toLowerCase();
  if (s === "customer" || s === "evangelist") return "existing_customer";
  if (s === "opportunity") return "open_deal";
  return null;
}
