import { normalizeEmail, normalizeLinkedinUrl } from "@/lib/leads/normalize";

/** What Outto sends to a Clay table for each lead. */
export type ClayOutbound = {
  outto_lead_id: string;
  outto_run_id: string;
  callback_url: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  email: string | null;
  linkedin_url: string | null;
  location: string | null;
  company_name: string | null;
  company_domain: string | null;
};

export type ClayLead = {
  id: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  email: string | null;
  linkedin_url: string | null;
  location: string | null;
  properties: Record<string, unknown> | null;
};

/** Only Clay's own hosts, so a saved URL can't point Outto at anything else. */
export function isClayWebhookUrl(raw: string) {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && (u.hostname === "clay.com" || u.hostname.endsWith(".clay.com")) && !u.username && !u.password;
  } catch {
    return false;
  }
}

const ALIASES: Record<string, keyof Fill | "skip"> = {
  email: "email",
  work_email: "email",
  business_email: "email",
  title: "title",
  job_title: "title",
  location: "location",
  linkedin_url: "linkedin_url",
  linkedin: "linkedin_url",
  linkedin_profile: "linkedin_url",
  full_name: "full_name",
  name: "full_name",
  first_name: "first_name",
  last_name: "last_name",
  outto_lead_id: "skip",
  lead_id: "skip",
  outto_run_id: "skip",
  run_id: "skip",
  callback_url: "skip",
};

type Fill = { email: string; title: string; location: string; linkedin_url: string; full_name: string; first_name: string; last_name: string };

export const keyOf = (k: string) =>
  k
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);

const text = (v: unknown) => {
  if (v === null || v === undefined) return null;
  const s = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
  const t = s.trim();
  return t ? t.slice(0, 2000) : null;
};

/** The lead id a Clay result is for. */
export function resultLeadId(body: Record<string, unknown>) {
  const id = text(body.outto_lead_id ?? body.lead_id);
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null;
}

/**
 * Turns one Clay result into a lead update. Standard fields only fill blanks, so Clay never
 * overwrites what a person entered (its value is kept as clay_<field>); every other column lands in the lead's properties
 * (usable as {{variables}} in templates), replacing earlier Clay values.
 */
export function clayPatch(lead: ClayLead, body: Record<string, unknown>) {
  const patch: Partial<Fill & { email_status: string }> = {};
  const props: Record<string, string> = {};
  let extra = 0;
  for (const [rawKey, value] of Object.entries(body)) {
    const key = keyOf(rawKey);
    if (!key) continue;
    const v = text(value);
    if (v === null) continue;
    const field = ALIASES[key];
    if (field === "skip") continue;
    if (field) {
      if (lead[field] || patch[field]) {
        // already set: keep Clay's value next to it instead of overwriting
        props[`clay_${field}`] = v;
        continue;
      }
      if (field === "email") {
        const e = normalizeEmail(v);
        if (e) {
          patch.email = e;
          patch.email_status = "unknown";
        }
      } else if (field === "linkedin_url") {
        const u = normalizeLinkedinUrl(v);
        if (u) patch.linkedin_url = u;
      } else {
        patch[field] = v.slice(0, 500);
      }
      continue;
    }
    if (extra >= 50) continue;
    props[key] = v;
    extra++;
  }
  const properties = Object.keys(props).length ? { ...(lead.properties ?? {}), ...props } : null;
  return { patch, properties, fields: [...Object.keys(patch).filter((k) => k !== "email_status"), ...Object.keys(props)] };
}
