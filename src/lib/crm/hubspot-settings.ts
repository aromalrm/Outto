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
  /** LinkedIn-only leads have no email; create a contact for them anyway */
  contacts_without_email: z.boolean().default(true),
});
export type HubspotSettings = z.infer<typeof HubspotSettings>;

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
