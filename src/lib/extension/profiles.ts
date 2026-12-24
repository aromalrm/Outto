import { z } from "zod";
import { normalizeLinkedinUrl, splitName, type LeadInput } from "@/lib/leads/normalize";

/** What the extension reads off a LinkedIn page for one person. */
export const PageProfile = z.object({
  linkedin_url: z.string().max(500),
  full_name: z.string().max(200).nullish(),
  headline: z.string().max(500).nullish(),
  location: z.string().max(200).nullish(),
  company: z.string().max(200).nullish(),
});
export type PageProfile = z.infer<typeof PageProfile>;

const clean = (s: string | null | undefined) => {
  const v = (s ?? "").replace(/\s+/g, " ").trim();
  return v ? v : null;
};

/** Page profiles to import rows: only real /in/ profiles, one per URL. Pure. */
export function profilesToLeads(profiles: PageProfile[], page?: string | null): LeadInput[] {
  const seen = new Set<string>();
  const out: LeadInput[] = [];
  for (const p of profiles) {
    const url = normalizeLinkedinUrl(p.linkedin_url);
    if (!url || !/linkedin\.com\/in\//.test(url) || seen.has(url)) continue;
    seen.add(url);
    // LinkedIn hides out-of-network names as "LinkedIn Member"
    const name = clean(p.full_name);
    const full = name && !/^linkedin member$/i.test(name) ? name : null;
    const { first, last } = splitName(full);
    const headline = clean(p.headline);
    out.push({
      full_name: full,
      first_name: first,
      last_name: last,
      title: headline,
      email: null,
      linkedin_url: url,
      location: clean(p.location),
      company_name: clean(p.company),
      company_domain: null,
      properties: page ? { found_on: page.slice(0, 500) } : {},
    });
  }
  return out;
}
