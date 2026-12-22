"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { STEP_CHANNEL, STEP_TYPES, StepConfig, type StepType } from "@/lib/campaigns/steps";
import { leadVars, type TemplateVars } from "@/lib/campaigns/template";
import { safeSearch } from "@/lib/services/leads";

const StepIn = z.object({ id: z.uuid(), type: z.enum(STEP_TYPES), config: z.record(z.string(), z.unknown()) });

export async function saveSequence(campaignId: string, steps: unknown[]): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  const id = z.uuid().parse(campaignId);
  const parsed = z.array(StepIn).max(30).safeParse(steps);
  if (!parsed.success) return { ok: false, error: "The sequence couldn't be read." };
  const rows = [];
  for (const [i, s] of parsed.data.entries()) {
    const cfg = StepConfig[s.type as StepType].safeParse(s.config);
    if (!cfg.success) return { ok: false, error: `Step ${i + 1} isn't set up correctly.` };
    rows.push({ id: s.id, type: s.type, channel: STEP_CHANNEL[s.type as StepType] ?? "", config: cfg.data });
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_sequence", { p_campaign: id, p_steps: rows });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/campaigns/${id}`, "layout");
  return { ok: true };
}

export type PreviewLead = { id: string; label: string; vars: TemplateVars };

/** Leads to preview messages against, with the current user as sender. */
export async function previewLeads(q: string, campaignId?: string): Promise<PreviewLead[]> {
  const me = await requireUser();
  const supabase = await createClient();
  let query = supabase.from("leads").select("id, full_name, first_name, last_name, title, location, company:companies(name)").limit(8);
  const term = safeSearch(q);
  if (term) query = query.or(`full_name.ilike.%${term}%,email.ilike.%${term}%`);
  else if (campaignId) {
    const { data: enr } = await supabase.from("enrollments").select("lead_id").eq("campaign_id", campaignId).limit(8);
    if (enr?.length) query = query.in("id", enr.map((e) => e.lead_id));
  }
  const { data } = await query;
  return (data ?? []).map((l) => {
    const lead = { ...l, company: l.company as unknown as { name: string | null } | null };
    return {
      id: l.id,
      label: [l.full_name ?? "Unnamed", lead.company?.name].filter(Boolean).join(" · "),
      vars: leadVars(lead, { full_name: me.full_name }),
    };
  });
}
