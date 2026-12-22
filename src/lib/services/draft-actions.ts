"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { INVITE_NOTE_MAX } from "@/lib/campaigns/steps";

/** Approves a draft, optionally with edits. The scheduler sends it at the sender's next slot. */
export async function approveDraft(form: FormData) {
  const user = await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const body = z.string().trim().min(1).max(10000).parse(form.get("body"));
  const subject = form.get("subject");
  const supabase = await createClient();
  const { data: d } = await supabase.from("drafts").select("step:campaign_steps(type)").eq("id", id).single();
  const type = (d?.step as unknown as { type: string } | null)?.type;
  if (type === "invite" && body.length > INVITE_NOTE_MAX) throw new Error(`Invite notes are limited to ${INVITE_NOTE_MAX} characters.`);
  await supabase
    .from("drafts")
    .update({
      body,
      ...(typeof subject === "string" ? { subject: subject.trim().slice(0, 300) } : {}),
      status: "approved",
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "awaiting_review");
  revalidatePath("/approvals");
}

/** Discards a draft and stops that lead's sequence. */
export async function discardDraft(form: FormData) {
  const user = await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const supabase = await createClient();
  const { data } = await supabase
    .from("drafts")
    .update({ status: "discarded", reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "awaiting_review")
    .select("enrollment_id")
    .single();
  if (data?.enrollment_id) {
    await supabase.from("enrollments").update({ status: "stopped", stop_reason: "draft_discarded" }).eq("id", data.enrollment_id);
  }
  revalidatePath("/approvals");
}

export async function approveAllForCampaign(form: FormData) {
  const user = await requireUser();
  const campaignId = z.uuid().parse(form.get("campaign_id"));
  const supabase = await createClient();
  const { data: enr } = await supabase.from("enrollments").select("id").eq("campaign_id", campaignId).eq("status", "waiting").limit(5000);
  const ids = (enr ?? []).map((e) => e.id);
  for (let i = 0; i < ids.length; i += 200) {
    await supabase
      .from("drafts")
      .update({ status: "approved", reviewed_by: user.id, reviewed_at: new Date().toISOString() })
      .eq("status", "awaiting_review")
      .in("enrollment_id", ids.slice(i, i + 200));
  }
  revalidatePath("/approvals");
}
