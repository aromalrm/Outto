"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { currentActor } from "@/lib/agent/actor";

type Result = { ok: true } | { ok: false; error: string };
const Id = z.uuid();
const Name = z.string().trim().min(1, "Give it a name.").max(120);

/** Opens another workspace: everything in the app then shows that workspace. */
export async function switchWorkspace(form: FormData) {
  await requireUser();
  const id = Id.safeParse(form.get("workspace"));
  if (!id.success) return;
  const supabase = await createClient();
  await supabase.rpc("switch_workspace", { p_ws: id.data });
  revalidatePath("/", "layout");
  redirect("/home");
}

async function adminOnly() {
  const me = await requireUser();
  if (currentActor()) return { me, error: "Workspaces are managed in Outto, not over the API." };
  if (me.role !== "admin") return { me, error: "Only admins can manage workspaces." };
  return { me, error: null };
}

export async function createWorkspace(input: { name: string }): Promise<Result & { id?: string }> {
  const { error: denied } = await adminOnly();
  if (denied) return { ok: false, error: denied };
  const name = Name.safeParse(input.name);
  if (!name.success) return { ok: false, error: name.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.from("workspaces").insert({ name: name.data }).select("id").single();
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return { ok: true, id: data.id };
}

export async function renameWorkspace(input: { id: string; name: string }): Promise<Result> {
  const { error: denied } = await adminOnly();
  if (denied) return { ok: false, error: denied };
  const v = z.object({ id: Id, name: Name }).safeParse(input);
  if (!v.success) return { ok: false, error: v.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.from("workspaces").update({ name: v.data.name }).eq("id", v.data.id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "Workspace not found." };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Archived workspaces drop out of the switcher; their data stays. Campaigns in them keep their own status. */
export async function archiveWorkspace(input: { id: string; archived: boolean }): Promise<Result> {
  const { error: denied } = await adminOnly();
  if (denied) return { ok: false, error: denied };
  const v = z.object({ id: Id, archived: z.boolean() }).safeParse(input);
  if (!v.success) return { ok: false, error: "Invalid workspace" };
  const supabase = await createClient();
  if (v.data.archived) {
    const { data: current } = await supabase.rpc("current_workspace_id");
    if (current === v.data.id) return { ok: false, error: "Switch to another workspace before archiving this one." };
    const { count } = await supabase.from("workspaces").select("id", { count: "exact", head: true }).is("archived_at", null);
    if ((count ?? 0) <= 1) return { ok: false, error: "Keep at least one workspace open." };
  }
  const { data, error } = await supabase
    .from("workspaces")
    .update({ archived_at: v.data.archived ? new Date().toISOString() : null })
    .eq("id", v.data.id)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "Workspace not found." };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Which workspaces a member can open. Admins open all of them, so this only applies to members. */
export async function setMemberWorkspaces(input: { userId: string; workspaceIds: string[] }): Promise<Result> {
  const { error: denied } = await adminOnly();
  if (denied) return { ok: false, error: denied };
  const v = z.object({ userId: Id, workspaceIds: z.array(Id).max(500) }).safeParse(input);
  if (!v.success) return { ok: false, error: "Invalid request" };
  const supabase = await createClient();
  const { data: have, error } = await supabase.from("workspace_members").select("workspace_id").eq("user_id", v.data.userId);
  if (error) return { ok: false, error: error.message };
  const want = new Set(v.data.workspaceIds);
  const had = new Set((have ?? []).map((r) => r.workspace_id));
  const add = [...want].filter((id) => !had.has(id));
  const drop = [...had].filter((id) => !want.has(id));
  if (add.length) {
    const { error: e } = await supabase.from("workspace_members").insert(add.map((workspace_id) => ({ workspace_id, user_id: v.data.userId })));
    if (e) return { ok: false, error: e.message };
  }
  if (drop.length) {
    const { error: e } = await supabase.from("workspace_members").delete().eq("user_id", v.data.userId).in("workspace_id", drop);
    if (e) return { ok: false, error: e.message };
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function renameOrganization(input: { name: string }): Promise<Result> {
  const { me, error: denied } = await adminOnly();
  if (denied) return { ok: false, error: denied };
  const name = Name.safeParse(input.name);
  if (!name.success) return { ok: false, error: name.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("organizations").update({ name: name.data }).eq("id", me.organization_id!);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Sets aside LinkedIn seats for a workspace (null: it shares whatever the organization has free). */
export async function setWorkspaceSeats(input: { id: string; seats: number | null }): Promise<Result> {
  const { error: denied } = await adminOnly();
  if (denied) return { ok: false, error: denied };
  const v = z.object({ id: Id, seats: z.number().int().min(0).max(10_000).nullable() }).safeParse(input);
  if (!v.success) return { ok: false, error: "Seats must be a whole number." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("workspaces").update({ linkedin_seats: v.data.seats }).eq("id", v.data.id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "Workspace not found." };
  revalidatePath("/settings");
  revalidatePath("/senders");
  return { ok: true };
}
