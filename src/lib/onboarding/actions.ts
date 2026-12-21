"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const TOTAL = 4;

async function setStep(userId: string, step: number) {
  const supabase = await createClient();
  await supabase.from("users").update({ onboarding_step: Math.min(TOTAL, Math.max(1, step)) }).eq("id", userId);
}

export async function saveProfile(form: FormData) {
  const user = await requireUser();
  const data = z
    .object({
      full_name: z.string().trim().min(1).max(120),
      title: z.string().trim().max(120).optional(),
      timezone: z.string().trim().min(1).max(64),
    })
    .safeParse({
      full_name: form.get("full_name"),
      title: form.get("title") || undefined,
      timezone: form.get("timezone"),
    });
  if (!data.success) redirect("/onboarding?step=1&error=" + encodeURIComponent("Add your name and timezone."));
  const supabase = await createClient();
  await supabase
    .from("users")
    .update({ ...data.data, onboarding_step: Math.max(2, user.onboarding_step) })
    .eq("id", user.id);
  redirect("/onboarding?step=2");
}

export async function goToStep(form: FormData) {
  const user = await requireUser();
  const step = Number(form.get("step"));
  await setStep(user.id, Math.max(user.onboarding_step, step));
  redirect(`/onboarding?step=${step}`);
}

export async function finishOnboarding(form: FormData) {
  const user = await requireUser();
  const supabase = await createClient();
  const url = String(form.get("sales_nav_url") ?? "").trim();
  if (url) {
    const ok = /^https:\/\/(www\.)?linkedin\.com\/(sales|search)\//.test(url);
    if (!ok) redirect("/onboarding?step=4&error=" + encodeURIComponent("Paste a LinkedIn or Sales Navigator search URL."));
    await supabase.from("lead_lists").insert({
      name: String(form.get("list_name") || "First list"),
      source: { type: url.includes("/sales/") ? "sales_nav" : "linkedin_search", url, status: "pending_import" },
      created_by: user.id,
    });
  }
  await supabase.from("users").update({ onboarded_at: new Date().toISOString() }).eq("id", user.id);
  redirect("/home");
}
