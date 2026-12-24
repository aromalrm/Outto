"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { BRIEF_FIELDS } from "@/lib/campaigns/brief";
import { defaultConfig } from "@/lib/campaigns/steps";

const STARTER = [
  { type: "view_profile" },
  { type: "invite" },
  { type: "wait_connected" },
  { type: "message" },
  { type: "wait" },
  { type: "message" },
] as const;

export async function createCampaign(form: FormData) {
  const user = await requireUser();
  const name = z.string().trim().min(1).max(100).safeParse(form.get("name"));
  if (!name.success) redirect("/campaigns?error=" + encodeURIComponent("Give the campaign a name."));
  const starter = form.get("starter") === "linkedin";
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("campaigns")
    .insert({ name: name.data, owner_user_id: user.id })
    .select("id")
    .single();
  if (error) redirect("/campaigns?error=" + encodeURIComponent(error.message));
  if (starter) {
    await supabase.from("campaign_steps").insert(
      STARTER.map((s, i) => ({ campaign_id: data.id, position: i, type: s.type, config: defaultConfig(s.type) })),
    );
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${data.id}/brief`);
}

export type SaveState = { ok?: string; error?: string } | undefined;

export async function saveBrief(_: SaveState, form: FormData): Promise<SaveState> {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const name = z.string().trim().min(1).max(100).safeParse(form.get("name"));
  if (!name.success) return { error: "Give the campaign a name." };
  const brief = Object.fromEntries(BRIEF_FIELDS.map((f) => [f.key, String(form.get(f.key) ?? "").trim().slice(0, 2000)]));
  const supabase = await createClient();
  const { error } = await supabase.from("campaigns").update({ name: name.data, brief }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/campaigns/${id}`, "layout");
  return { ok: "Saved." };
}

export async function saveSenders(_: SaveState, form: FormData): Promise<SaveState> {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const senderIds = z.array(z.uuid()).max(50).parse(form.getAll("sender_id"));
  const supabase = await createClient();
  const { error } = await supabase.from("campaigns").update({ sender_ids: senderIds }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/campaigns/${id}`, "layout");
  revalidatePath("/campaigns");
  return { ok: "Saved." };
}

export async function archiveCampaign(form: FormData) {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const supabase = await createClient();
  await supabase.from("enrollments").update({ status: "stopped", stop_reason: "campaign_archived" }).eq("campaign_id", id).in("status", ["active", "waiting"]);
  await supabase.from("campaigns").update({ status: "archived" }).eq("id", id);
  revalidatePath("/campaigns");
  redirect("/campaigns");
}
