import "server-only";
import { contactsWithOpenDeals, hubspotCompaniesByDomain, hubspotContactsByEmail } from "@/lib/hubspot";
import { hubspotSuppressionReason } from "@/lib/leads/enrich";
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;
type Reason = "existing_customer" | "open_deal";

const chunks = <T,>(xs: T[], n = 100) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** Runs `fn` over `items`, `n` at a time. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<unknown>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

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
  const relink: { id: string; hubspot_id: string }[] = [];
  for (const l of leads) {
    const c = l.email ? byEmail.get(l.email.toLowerCase()) : undefined;
    if (!c) continue;
    if (l.hubspot_id !== c.id) {
      relink.push({ id: l.id, hubspot_id: c.id });
      l.hubspot_id = c.id;
    }
    linked++;
    const reason = hubspotSuppressionReason(c.properties.lifecyclestage);
    if (reason) {
      toSuppress.push({ lead_id: l.id, reason, note: `HubSpot contact ${c.id} (${c.properties.lifecyclestage})` });
      flagged.add(l.id);
    }
  }

  await pool(relink, 10, async (r) => {
    const { error } = await db.from("leads").update({ hubspot_id: r.hubspot_id }).eq("id", r.id);
    if (error) throw new Error(error.message);
  });

  // open deals on any linked contact
  const contactToLeads = new Map<string, string[]>();
  for (const l of leads) if (l.hubspot_id && !flagged.has(l.id)) contactToLeads.set(l.hubspot_id, [...(contactToLeads.get(l.hubspot_id) ?? []), l.id]);
  for (const batch of chunks([...contactToLeads.keys()])) {
    const open = await contactsWithOpenDeals(batch);
    for (const [contactId, deal] of open) {
      for (const leadId of contactToLeads.get(contactId) ?? []) {
        toSuppress.push({ lead_id: leadId, reason: "open_deal", note: `Open HubSpot deal: ${deal.name}` });
        flagged.add(leadId);
      }
    }
  }

  // customer companies
  const domains = [...new Set(leads.map((l) => l.company?.domain?.toLowerCase()).filter((d): d is string => !!d))];
  const companyLinks: { domain: string; id: string }[] = [];
  for (const batch of chunks(domains)) {
    for (const co of await hubspotCompaniesByDomain(batch)) {
      const domain = String(co.properties.domain ?? "").toLowerCase();
      if (!domain) continue;
      companyLinks.push({ domain, id: co.id });
      if (hubspotSuppressionReason(co.properties.lifecyclestage) === "existing_customer") {
        toSuppress.push({ domain, reason: "existing_customer", note: `HubSpot company ${co.properties.name ?? co.id} is a customer` });
        for (const l of leads) if (l.company?.domain?.toLowerCase() === domain) flagged.add(l.id);
      }
    }
  }

  await pool(companyLinks, 10, async (c) => {
    await db.from("companies").update({ hubspot_id: c.id }).eq("domain", c.domain);
  });

  // skip ones already suppressed for the same reason (read once, insert the rest together)
  const have = new Set<string>();
  const reasons = ["existing_customer", "open_deal"];
  for (const ids of chunks([...new Set(toSuppress.flatMap((x) => (x.lead_id ? [x.lead_id] : [])))], 200)) {
    const { data } = await db.from("suppressions").select("lead_id, reason").in("lead_id", ids).in("reason", reasons);
    for (const r of data ?? []) have.add(`l:${r.lead_id}:${r.reason}`);
  }
  for (const ds of chunks([...new Set(toSuppress.flatMap((x) => (x.domain ? [x.domain] : [])))], 200)) {
    const { data } = await db.from("suppressions").select("domain, reason").in("domain", ds).in("reason", reasons);
    for (const r of data ?? []) have.add(`d:${r.domain}:${r.reason}`);
  }
  const rows = toSuppress.filter((x) => {
    const key = x.lead_id ? `l:${x.lead_id}:${x.reason}` : `d:${x.domain}:${x.reason}`;
    if (have.has(key)) return false;
    have.add(key);
    return true;
  });
  let added = 0;
  for (const batch of chunks(rows, 500)) {
    const { error } = await db.from("suppressions").insert(batch.map((x) => ({ lead_id: x.lead_id ?? null, domain: x.domain ?? null, reason: x.reason, note: x.note, source: "hubspot", created_by: userId })));
    if (error) throw new Error(error.message);
    added += batch.length;
  }
  return { checked: leads.length, linked, added, suppressedLeadIds: [...flagged] };
}
