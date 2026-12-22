"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export async function createList(form: FormData) {
  const user = await requireUser();
  const name = z.string().trim().min(1).max(80).safeParse(form.get("name"));
  if (!name.success) redirect("/leads?error=" + encodeURIComponent("Give the list a name."));
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lead_lists")
    .insert({ name: name.data, created_by: user.id })
    .select("id")
    .single();
  if (error) redirect("/leads?error=" + encodeURIComponent(error.message));
  revalidatePath("/leads");
  redirect(`/leads?list=${data.id}`);
}

export async function renameList(form: FormData) {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const name = z.string().trim().min(1).max(80).parse(form.get("name"));
  const supabase = await createClient();
  await supabase.from("lead_lists").update({ name }).eq("id", id);
  revalidatePath("/leads");
}

export async function deleteList(form: FormData) {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const supabase = await createClient();
  await supabase.from("lead_lists").delete().eq("id", id); // members cascade; leads stay
  revalidatePath("/leads");
  redirect("/leads");
}

export async function addToList(form: FormData) {
  await requireUser();
  const listId = z.uuid().parse(form.get("list_id"));
  const leadIds = z.array(z.uuid()).min(1).max(500).parse(form.getAll("lead_id"));
  const supabase = await createClient();
  await supabase.from("lead_list_members").upsert(
    leadIds.map((lead_id) => ({ list_id: listId, lead_id })),
    { onConflict: "list_id,lead_id", ignoreDuplicates: true },
  );
  revalidatePath("/leads");
}

export async function removeFromList(form: FormData) {
  await requireUser();
  const listId = z.uuid().parse(form.get("list_id"));
  const leadIds = z.array(z.uuid()).min(1).max(500).parse(form.getAll("lead_id"));
  const supabase = await createClient();
  await supabase.from("lead_list_members").delete().eq("list_id", listId).in("lead_id", leadIds);
  revalidatePath("/leads");
}

export async function deleteLeads(form: FormData) {
  const user = await requireUser();
  if (user.role !== "admin") return;
  const leadIds = z.array(z.uuid()).min(1).max(500).parse(form.getAll("lead_id"));
  const supabase = await createClient();
  await supabase.from("leads").delete().in("id", leadIds);
  revalidatePath("/leads");
}
