import { normalizeLinkedinUrl, splitName, type LeadInput } from "./normalize";
import type { PostComment, PostReaction } from "@/lib/unipile";

/**
 * The id Unipile's "get post" takes, from a pasted post URL. LinkedIn writes the same post
 * several ways: /posts/<slug>-activity-<n>-xxxx, /feed/update/urn:li:activity:<n>,
 * and ugcPost or share ids, which need their full urn.
 */
export function parsePostUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
  let path: string;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    path = u.pathname;
  }
  const urn = path.match(/urn:li:(activity|ugcPost|share):(\d{10,25})/i);
  if (urn) return urn[1].toLowerCase() === "activity" ? urn[2] : `urn:li:${urn[1].toLowerCase() === "ugcpost" ? "ugcPost" : "share"}:${urn[2]}`;
  const slug = path.match(/^\/posts\/[^/]*?-(activity|ugcPost|share)-(\d{10,25})/i);
  if (slug) return slug[1].toLowerCase() === "activity" ? slug[2] : `urn:li:${slug[1].toLowerCase() === "ugcpost" ? "ugcPost" : "share"}:${slug[2]}`;
  return null;
}

// LinkedIn member ids (ACoAA…, ACwAA…) sometimes stand where a public profile slug would be
const MEMBER_ID = /^AC[a-zA-Z0-9]A[A-Za-z0-9_-]{20,}$/;

function personFromProfile(opts: {
  id?: string | null;
  name?: string | null;
  headline?: string | null;
  profileUrl?: string | null;
  publicIdentifier?: string | null;
  networkDistance?: string | null;
  engaged: string;
}): LeadInput | null {
  let providerId = opts.id && MEMBER_ID.test(opts.id) ? opts.id : null;
  let linkedin_url: string | null = null;
  const slug = opts.profileUrl?.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1] ?? null;
  if (slug && MEMBER_ID.test(slug)) providerId ??= slug;
  else linkedin_url = normalizeLinkedinUrl(opts.profileUrl);
  if (!linkedin_url && opts.publicIdentifier) linkedin_url = normalizeLinkedinUrl(`https://www.linkedin.com/in/${opts.publicIdentifier}`);
  if (!linkedin_url && !providerId) return null;

  const name = (opts.name ?? "").replace(/\s+/g, " ").trim() || null;
  const full_name = name && name.toLowerCase() !== "linkedin member" ? name : null;
  const split = splitName(full_name);
  const headline = (opts.headline ?? "").replace(/\s+/g, " ").trim() || null;
  const properties: Record<string, string> = { engaged: opts.engaged };
  if (opts.networkDistance) properties.network_distance = opts.networkDistance.replace(/^DISTANCE_/, "").replace(/_DEGREE$/, "");
  return {
    full_name,
    first_name: split.first,
    last_name: split.last,
    title: headline ? headline.slice(0, 300) : null,
    email: null,
    linkedin_url,
    linkedin_provider_id: providerId,
    location: null,
    company_name: null,
    company_domain: null,
    properties,
  };
}

/** A person who reacted, as a lead; companies and unnamed members are left out. */
export function reactionToLead(r: PostReaction): LeadInput | null {
  const a = r.author;
  if (!a) return null;
  if (a.type && !/individual|person|people/i.test(a.type)) return null;
  if (a.profile_url && /linkedin\.com\/company\//i.test(a.profile_url)) return null;
  return personFromProfile({
    id: a.id,
    name: a.name,
    headline: a.headline,
    profileUrl: a.profile_url,
    publicIdentifier: a.public_identifier,
    networkDistance: a.network_distance,
    engaged: `reacted${r.value ? ` (${r.value.toLowerCase()})` : ""}`,
  });
}

/** A person who commented, as a lead, with the comment kept for personalisation. */
export function commentToLead(c: PostComment): LeadInput | null {
  const d = c.author_details;
  if (!d) return null;
  if (d.profile_url && /linkedin\.com\/company\//i.test(d.profile_url)) return null;
  const lead = personFromProfile({
    id: d.id,
    name: c.author,
    headline: d.headline,
    profileUrl: d.profile_url,
    networkDistance: d.network_distance,
    engaged: "commented",
  });
  if (lead && c.text) lead.properties.comment = c.text.replace(/\s+/g, " ").trim().slice(0, 500);
  return lead;
}

/** One person can both react and comment: keep one row, the comment's (it has more to go on). */
export function dedupeLeads(leads: LeadInput[]): LeadInput[] {
  const out = new Map<string, LeadInput>();
  for (const l of leads) {
    const key = l.linkedin_provider_id ?? l.linkedin_url ?? "";
    if (!key) continue;
    const prev = out.get(key);
    if (!prev || (l.properties.comment && !prev.properties.comment)) out.set(key, l);
  }
  return [...out.values()];
}
