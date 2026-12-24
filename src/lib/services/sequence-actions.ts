"use server";

import { canSee } from "@/lib/services/visible";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { DraftGenerationError } from "@/lib/ai/claude";
import { previewContext, writeDraft } from "@/lib/ai/drafts";
import { anthropicConfigured, env } from "@/lib/env";
import { CONTENT_STEPS, STEP_CHANNEL, STEP_TYPES, StepConfig, type ContentStepType, type StepType } from "@/lib/campaigns/steps";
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

/** Writes a sample AI message for one lead from the step as currently edited. Nothing is saved or sent. */
export async function previewAiStep(input: {
  campaignId: string;
  leadId: string;
  stepType: ContentStepType;
  instructions: string;
  stepNumber: number;
  stepCount: number;
  subject?: string;
  template?: string;
}): Promise<{ ok: true; body: string; subject: string | null; rationale: string; issues: string[]; usedPosts: number; hasProfile: boolean } | { ok: false; error: string }> {
  const me = await requireUser();
  const v = z
    .object({
      campaignId: z.uuid(),
      leadId: z.uuid(),
      stepType: z.enum(CONTENT_STEPS),
      instructions: z.string().max(4000),
      stepNumber: z.number().int().min(1).max(100),
      stepCount: z.number().int().min(1).max(100),
      subject: z.string().max(300).optional(),
      template: z.string().max(5000).optional(),
    })
    .parse(input);
  if (!anthropicConfigured) return { ok: false, error: "Add ANTHROPIC_API_KEY to preview AI steps." };
  if (!env.supabaseServiceKey) return { ok: false, error: "Add SUPABASE_SECRET_KEY to preview AI steps." };
  if (!(await canSee("campaigns", v.campaignId)) || !(await canSee("leads", v.leadId))) return { ok: false, error: "Lead or campaign not found." };
  try {
    const ctx = await previewContext(createAdminClient(), { ...v, senderName: me.full_name ?? null });
    const out = await writeDraft(ctx);
    return { ok: true, body: out.body, subject: out.subject, rationale: out.rationale, issues: out.issues, usedPosts: ctx.posts.length, hasProfile: !!ctx.profile };
  } catch (err) {
    return { ok: false, error: err instanceof DraftGenerationError ? err.message : "Claude could not write a preview. Try again." };
  }
}

export type SavedPrompt = { id: string; name: string; prompt: string; step_type: string | null; mine: boolean };

/** The team's saved AI prompts: ones for this kind of step first, then the rest. */
export async function listSavedPrompts(stepType?: string): Promise<SavedPrompt[]> {
  const me = await requireUser();
  const supabase = await createClient();
  const { data } = await supabase.from("saved_prompts").select("id, name, prompt, step_type, created_by").order("name").limit(200);
  return (data ?? [])
    .map((p) => ({ id: p.id, name: p.name, prompt: p.prompt, step_type: p.step_type, mine: p.created_by === me.id }))
    .sort((a, b) => Number(b.step_type === stepType) - Number(a.step_type === stepType));
}

export async function savePrompt(input: { name: string; prompt: string; stepType?: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  await requireUser();
  const v = z.object({ name: z.string().trim().min(1).max(80), prompt: z.string().trim().min(1).max(2000), stepType: z.enum(STEP_TYPES).optional() }).safeParse(input);
  if (!v.success) return { ok: false, error: "Give the prompt a name (up to 80 characters) and some instructions." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("saved_prompts")
    .insert({ name: v.data.name, prompt: v.data.prompt, step_type: v.data.stepType ?? null })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, id: data.id };
}

export async function deletePrompt(input: { id: string }): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  if (!z.uuid().safeParse(input.id).success) return { ok: false, error: "Invalid prompt" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("saved_prompts").delete().eq("id", input.id).select("id");
  if (error) return { ok: false, error: error.message };
  return data?.length ? { ok: true } : { ok: false, error: "Only the person who saved it, or an admin, can delete it." };
}
