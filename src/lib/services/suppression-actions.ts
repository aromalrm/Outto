"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { SUPPRESSION_REASONS, parseBulk } from "@/lib/leads/suppression";

export type AddState = { ok?: string; error?: string; invalid?: string[] } | undefined;

export async function addSuppressions(_: AddState, form: FormData): Promise<AddState> {
  const user = await requireUser();
  const reason = z.enum(SUPPRESSION_REASONS).safeParse(form.get("reason"));
  if (!reason.success) return { error: "Pick a reason." };
  const days = Number(form.get("expires_days") || 0);
  const note = String(form.get("note") ?? "").trim().slice(0, 300) || null;
  const { targets, invalid } = parseBulk(String(form.get("values") ?? ""));
  if (!targets.length) return { error: "Nothing to add. Paste emails, domains or LinkedIn profile URLs.", invalid };
  if (targets.length > 2000) return { error: "Add at most 2,000 at a time." };

  const supabase = await createClient();
  // skip ones that already have a live suppression with the same value
  const { data: existing } = await supabase
    .from("suppressions")
    .select("email, domain, linkedin_url")
    .or("expires_at.is.null,expires_at.gt." + new Date().toISOString());
  const have = new Set((existing ?? []).flatMap((s) => [s.email, s.domain, s.linkedin_url].filter(Boolean).map(String)));
  const fresh = targets.filter((t) => !have.has(Object.values(t)[0]));

  const expires_at = days > 0 ? new Date(Date.now() + days * 86_400_000).toISOString() : null;
  if (fresh.length) {
    const { error } = await supabase
      .from("suppressions")
      .insert(fresh.map((t) => ({ ...t, reason: reason.data, source: "manual", note, expires_at, created_by: user.id })));
    if (error) return { error: error.message };
  }
  revalidatePath("/leads/suppressions");
  revalidatePath("/leads");
  const dupes = targets.length - fresh.length;
  return {
    ok: `Added ${fresh.length}${dupes ? `, ${dupes} already suppressed` : ""}.`,
    invalid: invalid.length ? invalid : undefined,
  };
}

export async function removeSuppression(form: FormData) {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const supabase = await createClient();
  // RLS blocks members from lifting protected reasons
  await supabase.from("suppressions").delete().eq("id", id);
  revalidatePath("/leads/suppressions");
  revalidatePath("/leads");
}

export async function suppressLead(form: FormData) {
  const user = await requireUser();
  const leadId = z.uuid().parse(form.get("lead_id"));
  const reason = z.enum(SUPPRESSION_REASONS).parse(form.get("reason") || "manual");
  const supabase = await createClient();
  await supabase.from("suppressions").insert({ lead_id: leadId, reason, source: "manual", created_by: user.id });
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
}

export async function unsuppressLead(form: FormData) {
  await requireUser();
  const leadId = z.uuid().parse(form.get("lead_id"));
  const supabase = await createClient();
  await supabase.from("suppressions").delete().eq("lead_id", leadId);
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
}
