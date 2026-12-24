"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, workspaceId } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { apolloConfigured, hubspotConfigured } from "@/lib/env";
import { apolloBulkMatch } from "@/lib/apollo";
import { runHubspotCheck } from "@/lib/crm/hubspot-check";
import { apolloToPatch } from "@/lib/leads/enrich";

const Ids = z.array(z.uuid()).min(1).max(100);

type LeadRow = {
  id: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  email: string | null;
  email_status: string | null;
  linkedin_url: string | null;
  location: string | null;
  timezone: string | null;
  properties: Record<string, unknown>;
  company_id: string | null;
  company: { id: string; name: string | null; domain: string | null } | null;
};

export type EnrichOutcome = { ok: boolean; message: string };

/** Fills blanks on leads and their companies from Apollo. Never overwrites what a person entered. */
export async function enrichWithApollo(leadIds: string[]): Promise<EnrichOutcome> {
  const user = await requireUser();
  if (!apolloConfigured) return { ok: false, message: "Add APOLLO_API_KEY to enable Apollo enrichment." };
  const ids = Ids.parse(leadIds);
  const supabase = await createClient();
  const ws = await workspaceId();
  const { data } = await supabase
    .from("leads")
    .select("id, full_name, first_name, last_name, title, email, email_status, linkedin_url, location, timezone, properties, company_id, company:companies(id, name, domain)")
    .in("id", ids);
  const leads = (data ?? []) as unknown as LeadRow[];

  let matched = 0;
  let emails = 0;
  try {
    for (let i = 0; i < leads.length; i += 10) {
      const batch = leads.slice(i, i + 10);
      const results = await apolloBulkMatch(
        batch.map((l) => ({
          first_name: l.first_name,
          last_name: l.last_name,
          name: l.full_name,
          email: l.email,
          linkedin_url: l.linkedin_url,
          organization_name: l.company?.name,
          domain: l.company?.domain,
        })),
      );
      for (const [j, person] of results.entries()) {
        if (!person) continue;
        matched++;
        const l = batch[j];
        const { lead: p, company: c } = apolloToPatch(person);

        // company: attach by domain when the lead has none, or fill blanks on its own
        let companyId = l.company_id;
        if (c) {
          if (!l.company?.domain && c.domain) {
            const { data: co } = await supabase
              .from("companies")
              .upsert({ workspace_id: ws, domain: c.domain, name: c.name ?? l.company?.name ?? null }, { onConflict: "workspace_id,domain" })
              .select("id")
              .single();
            companyId = co?.id ?? companyId;
          }
          if (companyId) {
            const { data: cur } = await supabase.from("companies").select("name, linkedin_url, industry, size, funding").eq("id", companyId).single();
            if (cur) {
              const fill = Object.fromEntries(
                (["name", "linkedin_url", "industry", "size", "funding"] as const)
                  .filter((k) => !cur[k] && c[k])
                  .map((k) => [k, c[k]]),
              );
              if (Object.keys(fill).length) await supabase.from("companies").update(fill).eq("id", companyId);
            }
          }
        }

        const update: Record<string, unknown> = {};
        if (companyId && companyId !== l.company_id) update.company_id = companyId;
        if (!l.title && p.title) update.title = p.title;
        if (!l.location && p.location) update.location = p.location;
        if (!l.timezone && p.timezone) update.timezone = p.timezone;
        if (!l.email && p.email) {
          const { count } = await supabase.from("leads").select("id", { count: "exact", head: true }).ilike("email", p.email);
          if (!count) {
            update.email = p.email;
            update.email_status = p.email_status;
            emails++;
          }
        }
        if (!l.linkedin_url && p.linkedin_url) {
          const { count } = await supabase.from("leads").select("id", { count: "exact", head: true }).eq("linkedin_url", p.linkedin_url);
          if (!count) update.linkedin_url = p.linkedin_url;
        }
        if (p.apollo_id) update.properties = { ...l.properties, apollo_id: p.apollo_id };
        if (Object.keys(update).length) await supabase.from("leads").update(update).eq("id", l.id);
      }
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Apollo enrichment failed." };
  } finally {
    revalidatePath("/leads");
  }

  await createAdminClient()
    .from("events")
    .insert({ type: "leads.enriched", workspace_id: ws, user_id: user.id, payload: { provider: "apollo", requested: leads.length, matched, emails } });
  return { ok: true, message: `Apollo matched ${matched} of ${leads.length}, found ${emails} new email${emails === 1 ? "" : "s"}.` };
}

/** Links leads to HubSpot and suppresses customers and people in open deals. */
export async function checkHubspot(leadIds: string[]): Promise<EnrichOutcome> {
  const user = await requireUser();
  if (!hubspotConfigured) return { ok: false, message: "Add HUBSPOT_ACCESS_TOKEN to enable HubSpot checks." };
  const ids = Ids.parse(leadIds);
  // the deployment's HubSpot belongs to the workspace that syncs to it; don't match other clients' leads against it
  const { data: owner } = await createAdminClient().from("integrations").select("workspace_id").eq("kind", "hubspot").eq("enabled", true).maybeSingle();
  if (owner && owner.workspace_id !== (await workspaceId())) {
    return { ok: false, message: "HubSpot is connected to another workspace. Check these leads from there." };
  }
  try {
    const r = await runHubspotCheck(await createClient(), ids, user.id);
    revalidatePath("/leads");
    revalidatePath("/leads/suppressions");
    return { ok: true, message: `Found ${r.linked} in HubSpot, added ${r.added} suppression${r.added === 1 ? "" : "s"}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "HubSpot check failed." };
  }
}
