"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { allRows } from "@/lib/supabase/pages";
import { checkDraft } from "@/lib/ai/context";
import { isContentStep, type StepType } from "@/lib/campaigns/steps";
import { DraftGenerationError } from "@/lib/ai/claude";
import { generateStepDraft } from "@/lib/ai/drafts";
import { anthropicConfigured, env } from "@/lib/env";

type Result = { ok: true; body?: string; subject?: string | null; rationale?: string; issues?: string[] } | { ok: false; error: string };

const Id = z.uuid();

/** Approves a draft with the reviewer's edits. The scheduler sends it at the sender's next slot, not before it is due. */
export async function approveDraft(input: { id: string; body: string; subject?: string | null }): Promise<Result> {
  const user = await requireUser();
  const id = Id.parse(input.id);
  const body = z.string().trim().min(1).max(10000).parse(input.body);
  const supabase = await createClient();
  const { data: d } = await supabase.from("drafts").select("status, subject, ai_context_snapshot, step:campaign_steps(type)").eq("id", id).single();
  const type = (d?.step as unknown as { type: string } | null)?.type;
  // a reply in an email thread keeps the thread's subject
  const threaded = !!(d?.ai_context_snapshot as { threaded?: boolean } | null)?.threaded;
  const subject = threaded ? (d?.subject ?? null) : (input.subject ?? null);
  if (type && isContentStep(type as StepType)) {
    const issues = checkDraft(type as StepType, body, subject);
    if (issues.length) return { ok: false, error: issues.join(". ") };
  }
  const { data } = await supabase
    .from("drafts")
    .update({
      body,
      ...((type === "email" || type === "inmail") && !threaded ? { subject: (subject ?? "").trim().slice(0, 300) } : {}),
      status: "approved",
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "awaiting_review")
    .select("id")
    .maybeSingle();
  revalidatePath("/approvals");
  return data ? { ok: true } : { ok: false, error: "Someone else already handled this draft." };
}

/** Discards a draft and stops that lead's sequence. */
export async function discardDraft(input: { id: string }): Promise<Result> {
  const user = await requireUser();
  const id = Id.parse(input.id);
  const supabase = await createClient();
  const { data } = await supabase
    .from("drafts")
    .update({ status: "discarded", reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["awaiting_review", "pending_generation", "failed"])
    .select("enrollment_id")
    .maybeSingle();
  if (data?.enrollment_id) {
    await supabase.from("enrollments").update({ status: "stopped", stop_reason: "draft_discarded" }).eq("id", data.enrollment_id).in("status", ["active", "waiting"]);
  }
  revalidatePath("/approvals");
  return data ? { ok: true } : { ok: false, error: "Someone else already handled this draft." };
}

function aiReady(): string | null {
  if (!anthropicConfigured) return "Add ANTHROPIC_API_KEY to write drafts with Claude.";
  if (!env.supabaseServiceKey) return "Add SUPABASE_SECRET_KEY to write drafts with Claude.";
  return null;
}

/** Rewrites an AI draft now, optionally following the reviewer's instruction. */
export async function regenerateDraft(input: { id: string; instruction?: string }): Promise<Result> {
  await requireUser();
  const id = Id.parse(input.id);
  const instruction = z.string().trim().max(1000).optional().parse(input.instruction) || undefined;
  const notReady = aiReady();
  if (notReady) return { ok: false, error: notReady };
  try {
    const r = await generateStepDraft(id, { instruction, fromStatus: "awaiting_review" });
    if (!r.updated) return { ok: false, error: "This draft was approved or discarded meanwhile." };
    revalidatePath("/approvals");
    return { ok: true, body: r.body, subject: r.subject, rationale: r.rationale, issues: r.issues };
  } catch (err) {
    return { ok: false, error: err instanceof DraftGenerationError ? err.message : "Claude could not write this draft. Try again." };
  }
}

/** Writes a pending or failed AI draft now instead of waiting for the background job. */
export async function writeDraftNow(input: { id: string }): Promise<Result> {
  await requireUser();
  const id = Id.parse(input.id);
  const notReady = aiReady();
  if (notReady) return { ok: false, error: notReady };
  // take the draft only if the background job isn't writing it right now, and hold it for 5 minutes
  const now = new Date();
  const leaseFree = new Date(now.getTime() - 5 * 60_000).toISOString();
  const db = createAdminClient();
  const { data } = await db
    .from("drafts")
    .update({ status: "pending_generation", error: null, generating_at: now.toISOString(), generation_attempts: 0 })
    .eq("id", id)
    .or(`and(status.eq.pending_generation,or(generating_at.is.null,generating_at.lt.${leaseFree})),and(status.eq.failed,body.eq.)`)
    .select("id")
    .maybeSingle();
  if (!data) {
    const { data: cur } = await db.from("drafts").select("status").eq("id", id).maybeSingle();
    return {
      ok: false,
      error: cur?.status === "pending_generation" ? "Claude is writing this one right now. It will show up under To review shortly." : "This draft is no longer waiting to be written.",
    };
  }
  try {
    const r = await generateStepDraft(id);
    revalidatePath("/approvals");
    return { ok: true, body: r.body, subject: r.subject, rationale: r.rationale, issues: r.issues };
  } catch (err) {
    const message = err instanceof DraftGenerationError ? err.message : "Claude could not write this draft. Try again.";
    await createAdminClient().from("drafts").update({ error: message, generating_at: null }).eq("id", id);
    return { ok: false, error: message };
  }
}

export async function approveAllForCampaign(form: FormData) {
  const user = await requireUser();
  const campaignId = Id.parse(form.get("campaign_id"));
  const supabase = await createClient();
  const drafts = await allRows(
    (from, to) =>
      supabase
        .from("drafts")
        .select("id, body, subject, step:campaign_steps(type), enrollment:enrollments!inner(campaign_id)")
        .eq("kind", "step")
        .eq("status", "awaiting_review")
        .eq("enrollment.campaign_id", campaignId)
        .order("id")
        .range(from, to),
    20_000,
  );
  // drafts with problems stay in the queue for a person to fix
  const ok = drafts
    .filter((d) => {
      const type = (d.step as unknown as { type: string } | null)?.type;
      return !(type && isContentStep(type as StepType)) || !checkDraft(type as StepType, d.body, d.subject).length;
    })
    .map((d) => d.id);
  for (let i = 0; i < ok.length; i += 200) {
    await supabase
      .from("drafts")
      .update({ status: "approved", reviewed_by: user.id, reviewed_at: new Date().toISOString() })
      .eq("status", "awaiting_review")
      .in("id", ok.slice(i, i + 200));
  }
  revalidatePath("/approvals");
}
