import "server-only";
import { contactsWithOpenDeals, hubspotCompaniesByDomain, hubspotContactsByEmail } from "@/lib/hubspot";
import { hubspotSuppressionReason } from "@/lib/leads/enrich";
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;
type Reason = "existing_customer" | "open_deal";

const chunks = <T,>(xs: T[], n = 100) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export type HubspotCheck = { checked: number; linked: number; added: number; suppressedLeadIds: string[] };

/**
 * Links leads to HubSpot contacts and companies, and suppresses existing customers and people
 * with an open deal (by lifecycle stage or an associated deal that isn't closed).
 */
export async function runHubspotCheck(db: Db, leadIds: string[], userId: string): Promise<HubspotCheck> {
  const leads: { id: string; email: string | null; hubspot_id: string | null; company: { id: string; domain: string | null } | null }[] = [];
  for (const ids of chunks(leadIds, 200)) {
    const { data, error } = await db.from("leads").select("id, email, hubspot_id, company:companies(id, domain)").in("id", ids);
    if (error) throw new Error(error.message);
    leads.push(...((data ?? []) as unknown as typeof leads));
  }

  const toSuppress: { lead_id?: string; domain?: string; reason: Reason; note: string }[] = [];
  const flagged = new Set<string>();
  let linked = 0;

  // contacts by email
  const emails = [...new Set(leads.map((l) => l.email?.toLowerCase()).filter((e): e is string => !!e))];
  const byEmail = new Map<string, { id: string; properties: Record<string, string | null> }>();
  for (const batch of chunks(emails)) for (const c of await hubspotContactsByEmail(batch)) byEmail.set(String(c.properties.email ?? "").toLowerCase(), c);
  for (const l of leads) {
    const c = l.email ? byEmail.get(l.email.toLowerCase()) : undefined;
    if (!c) continue;
    if (l.hubspot_id !== c.id) {
      await db.from("leads").update({ hubspot_id: c.id }).eq("id", l.id);
      l.hubspot_id = c.id;
    }
    linked++;
    const reason = hubspotSuppressionReason(c.properties.lifecyclestage);
    if (reason) {
      toSuppress.push({ lead_id: l.id, reason, note: `HubSpot contact ${c.id} (${c.properties.lifecyclestage})` });
      flagged.add(l.id);
    }
  }

  // open deals on any linked contact
  const contactToLeads = new Map<string, string[]>();
  for (const l of leads) if (l.hubspot_id && !flagged.has(l.id)) contactToLeads.set(l.hubspot_id, [...(contactToLeads.get(l.hubspot_id) ?? []), l.id]);
  for (const batch of chunks([...contactToLeads.keys()])) {
    const open = await contactsWithOpenDeals(batch);
    for (const [contactId, deal] of open) {
      for (const leadId of contactToLeads.get(contactId) ?? []) {
        toSuppress.push({ lead_id: leadId, reason: "open_deal", note: `Open HubSpot deal: ${deal}` });
        flagged.add(leadId);
      }
    }
  }

  // customer companies
  const domains = [...new Set(leads.map((l) => l.company?.domain?.toLowerCase()).filter((d): d is string => !!d))];
  for (const batch of chunks(domains)) {
    for (const co of await hubspotCompaniesByDomain(batch)) {
      const domain = String(co.properties.domain ?? "").toLowerCase();
      if (!domain) continue;
      await db.from("companies").update({ hubspot_id: co.id }).eq("domain", domain);
      if (hubspotSuppressionReason(co.properties.lifecyclestage) === "existing_customer") {
        toSuppress.push({ domain, reason: "existing_customer", note: `HubSpot company ${co.properties.name ?? co.id} is a customer` });
        for (const l of leads) if (l.company?.domain?.toLowerCase() === domain) flagged.add(l.id);
      }
    }
  }

  // skip ones already suppressed for the same reason
  let added = 0;
  for (const s of toSuppress) {
    let q = db.from("suppressions").select("id", { count: "exact", head: true }).eq("reason", s.reason);
    q = s.lead_id ? q.eq("lead_id", s.lead_id) : q.eq("domain", s.domain!);
    const { count } = await q;
    if (count) continue;
    const { error } = await db.from("suppressions").insert({ ...s, source: "hubspot", created_by: userId });
    if (!error) added++;
  }
  return { checked: leads.length, linked, added, suppressedLeadIds: [...flagged] };
}
