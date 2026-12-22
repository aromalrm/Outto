import { z } from "zod";

/** HubSpot lead statuses (the default `hs_lead_status` options). */
export const LEAD_STATUSES = ["NEW", "OPEN", "IN_PROGRESS", "OPEN_DEAL", "UNQUALIFIED", "ATTEMPTED_TO_CONTACT", "CONNECTED", "BAD_TIMING"] as const;
export const LEAD_STATUS_LABEL: Record<(typeof LEAD_STATUSES)[number], string> = {
  NEW: "New",
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  OPEN_DEAL: "Open deal",
  UNQUALIFIED: "Unqualified",
  ATTEMPTED_TO_CONTACT: "Attempted to contact",
  CONNECTED: "Connected",
  BAD_TIMING: "Bad timing",
};

/** Non-secret HubSpot settings, kept in `integrations.settings`. The token stays in the env. */
export const HubspotSettings = z.object({
  /** set on the contact when a reply is labeled interested; empty leaves it alone */
  interested_status: z.enum(LEAD_STATUSES).or(z.literal("")).default("IN_PROGRESS"),
  /** create a deal on the first interested reply */
  create_deal: z.boolean().default(false),
  deal_pipeline: z.string().trim().max(100).default("default"),
  deal_stage: z.string().trim().max(100).default("appointmentscheduled"),
  /** LinkedIn-only leads have no email: match them by name and company, and create a contact if none matches */
  contacts_without_email: z.boolean().default(false),
});
export type HubspotSettings = z.infer<typeof HubspotSettings>;

/** Statuses an interested reply may move a contact on from. Anything else was set by a rep and is kept. */
const OVERRIDABLE = new Set<string>(["NEW", "OPEN", "ATTEMPTED_TO_CONTACT", "BAD_TIMING"]);

/** Whether to set `target` on a contact whose lead status is `current`. */
export function shouldSetLeadStatus(current: string | null | undefined, target: string) {
  if (!target || current === target) return false;
  return !current || OVERRIDABLE.has(current);
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Picks the HubSpot contact that is this lead, for leads with no email. The name must match;
 * with a company on both sides it must match too. Returns null when nobody matches, and "ambiguous"
 * when several match equally well (don't guess, and don't create another).
 */
export function matchContactByName(
  lead: { firstname: string; lastname: string; company?: string | null },
  contacts: { id: string; properties: Record<string, string | null | undefined> }[],
) {
  const same = contacts.filter((c) => norm(c.properties.firstname) === norm(lead.firstname) && norm(c.properties.lastname) === norm(lead.lastname));
  const co = norm(lead.company);
  const pool = co ? same.filter((c) => !c.properties.company || norm(c.properties.company) === co) : same;
  const withCompany = co ? pool.filter((c) => norm(c.properties.company) === co) : [];
  if (withCompany.length === 1) return withCompany[0].id;
  if (withCompany.length > 1 || pool.length > 1) return "ambiguous" as const;
  return pool.length === 1 ? pool[0].id : null;
}

export function parseHubspotSettings(raw: unknown): HubspotSettings {
  const r = HubspotSettings.safeParse(raw ?? {});
  return r.success ? r.data : HubspotSettings.parse({});
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The text of a HubSpot note for LinkedIn activity and meetings. HubSpot notes are HTML. */
export function noteHtml(o: { title: string; meta: (string | null | undefined)[]; body?: string | null }) {
  const meta = o.meta.filter(Boolean).map((m) => esc(m!)).join(" · ");
  const body = o.body?.trim() ? `<p>${esc(o.body.trim()).replace(/\n/g, "<br>")}</p>` : "";
  return `<p><strong>${esc(o.title)}</strong></p>${meta ? `<p>${meta}</p>` : ""}${body}`;
}

/** Splits "Ana María Ruiz" into HubSpot's firstname / lastname. */
export function splitName(full: string | null | undefined, first?: string | null, last?: string | null) {
  if (first || last) return { firstname: first ?? "", lastname: last ?? "" };
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstname: "", lastname: "" };
  return { firstname: parts[0], lastname: parts.slice(1).join(" ") };
}

export function dealName(lead: { name: string; company?: string | null }, campaign?: string | null) {
  return [lead.company || lead.name, campaign ? `(${campaign})` : null].filter(Boolean).join(" ").slice(0, 200);
}
