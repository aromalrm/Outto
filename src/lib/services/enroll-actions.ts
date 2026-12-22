"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { allRows } from "@/lib/supabase/pages";
import { getCampaign, listSendersForPicker } from "@/lib/services/campaigns";
import { buildSeats, channelsNeeded } from "@/lib/campaigns/engine";
import { validateSequence } from "@/lib/campaigns/steps";
import { hubspotConfigured } from "@/lib/env";
import { runHubspotCheck } from "@/lib/crm/hubspot-check";

export type EnrollResult = { enrolled: number; suppressed: number; already: number; elsewhere: number; unreachable: number; hubspot?: number };
export type EnrollState = { result?: EnrollResult; error?: string } | undefined;

export async function enrollList(_: EnrollState, form: FormData): Promise<EnrollState> {
  const user = await requireUser();
  const campaignId = z.uuid().parse(form.get("campaign_id"));
  const listId = z.uuid().safeParse(form.get("list_id"));
  if (!listId.success) return { error: "Pick a list." };
  const supabase = await createClient();
  const members = await allRows((from, to) => supabase.from("lead_list_members").select("lead_id").eq("list_id", listId.data).order("lead_id").range(from, to), 20_000);
  const ids = members.map((m) => m.lead_id as string);
  if (!ids.length) return { error: "That list is empty." };

  // with HubSpot sync on, customers and people in open deals are suppressed before they're enrolled
  let hubspot: number | undefined;
  if (hubspotConfigured) {
    const { data: hs } = await supabase.from("integrations").select("enabled").eq("kind", "hubspot").maybeSingle();
    if (hs?.enabled) {
      try {
        // people already in this campaign were checked when they were added
        const already = await allRows((from, to) => supabase.from("enrollments").select("lead_id").eq("campaign_id", campaignId).order("id").range(from, to));
        const inCampaign = new Set(already.map((e) => e.lead_id as string));
        const fresh = ids.filter((id) => !inCampaign.has(id));
        if (fresh.length) hubspot = (await runHubspotCheck(supabase, fresh, user.id)).suppressedLeadIds.length;
      } catch (e) {
        return { error: `HubSpot check failed, so nobody was added: ${e instanceof Error ? e.message : "unknown error"}. Try again in a minute.` };
      }
    }
  }

  const { data, error } = await supabase.rpc("enroll_leads", { p_campaign: campaignId, p_lead_ids: ids });
  if (error) return { error: error.message };
  await createAdminClient()
    .from("events")
    .insert({ type: "campaign.enrolled", campaign_id: campaignId, user_id: user.id, payload: { list_id: listId.data, ...(data as object) } });
  revalidatePath(`/campaigns/${campaignId}`, "layout");
  revalidatePath("/campaigns");
  return { result: { ...(data as EnrollResult), hubspot } };
}

export type ControlState = { error?: string; issues?: string[] } | undefined;

export async function launchCampaign(_: ControlState, form: FormData): Promise<ControlState> {
  const user = await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const [c, senders] = await Promise.all([getCampaign(id), listSendersForPicker()]);
  if (!c) return { error: "Campaign not found." };
  const chosen = senders.filter((s) => c.sender_ids.includes(s.id) && s.status !== "disconnected");
  const errors = validateSequence(c.steps, {
    linkedin: chosen.some((s) => s.channel === "linkedin"),
    email: chosen.some((s) => s.channel === "email"),
  }).filter((i) => i.level === "error");
  if (errors.length) return { error: "Fix the sequence first.", issues: errors.map((e) => (e.step ? `Step ${e.step}: ` : "") + e.message) };
  if (!buildSeats(chosen, channelsNeeded(c.steps)).length) {
    return { error: "No teammate on this campaign has every account the sequence needs." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("campaigns")
    .update({ status: "active", launched_at: c.launched_at ?? new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: error.message };
  // wake everyone waiting for the launch
  await supabase.from("enrollments").update({ next_run_at: new Date().toISOString() }).eq("campaign_id", id).eq("status", "active").is("next_run_at", null);
  await createAdminClient().from("events").insert({ type: c.launched_at ? "campaign.resumed" : "campaign.launched", campaign_id: id, user_id: user.id });
  revalidatePath(`/campaigns/${id}`, "layout");
  revalidatePath("/campaigns");
  return {};
}

export async function pauseCampaign(_: ControlState, form: FormData): Promise<ControlState> {
  const user = await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const supabase = await createClient();
  const { error } = await supabase.from("campaigns").update({ status: "paused" }).eq("id", id).eq("status", "active");
  if (error) return { error: error.message };
  // queued sends wait; the scheduler skips tasks of paused campaigns
  await createAdminClient().from("events").insert({ type: "campaign.paused", campaign_id: id, user_id: user.id });
  revalidatePath(`/campaigns/${id}`, "layout");
  revalidatePath("/campaigns");
  return {};
}

export async function stopEnrollments(form: FormData) {
  await requireUser();
  const campaignId = z.uuid().parse(form.get("campaign_id"));
  const ids = z.array(z.uuid()).min(1).max(500).parse(form.getAll("enrollment_id"));
  const supabase = await createClient();
  await supabase
    .from("enrollments")
    .update({ status: "stopped", stop_reason: "stopped_by_user" })
    .in("id", ids)
    .in("status", ["active", "waiting"]);
  // the enrollments_end trigger cancels queued tasks and discards open drafts
  revalidatePath(`/campaigns/${campaignId}`, "layout");
}
