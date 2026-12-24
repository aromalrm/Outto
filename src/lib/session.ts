import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { currentActor } from "@/lib/agent/actor";

export type Profile = {
  id: string;
  email: string;
  full_name: string | null;
  role: "admin" | "member";
  timezone: string;
  title: string | null;
  onboarding_step: number;
  onboarded_at: string | null;
  organization_id: string | null;
};

export const PROFILE_COLS = "id, email, full_name, role, timezone, title, onboarding_step, onboarded_at, organization_id";

/** Current member profile, or redirect to sign-in. Cached per request. */
export const requireUser = cache(async (): Promise<Profile> => {
  const actor = currentActor();
  if (actor) return actor.user;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/sign-in");
  const { data } = await supabase.from("users").select(PROFILE_COLS).eq("id", user.id).maybeSingle();
  if (!data) redirect("/sign-in?error=" + encodeURIComponent("This account isn't invited yet."));
  return data as Profile;
});

export type Workspace = { id: string; name: string; archived_at: string | null };

/**
 * The workspace this request works in, and the others this person can open.
 * Every tenant query is scoped to `current` by RLS; service-role code passes `current.id` itself.
 */
export const requireWorkspace = cache(async (): Promise<{ current: Workspace; all: Workspace[] }> => {
  await requireUser();
  const supabase = await createClient();
  const [{ data: id }, { data: all }] = await Promise.all([
    supabase.rpc("current_workspace_id"),
    supabase.from("workspaces").select("id, name, archived_at").order("created_at"),
  ]);
  const list = (all ?? []) as Workspace[];
  const current = list.find((w) => w.id === id);
  if (!current) redirect("/sign-in?error=" + encodeURIComponent("You don't have access to a workspace yet. Ask an admin to add you to one."));
  return { current, all: list };
});

/** Current workspace id, for service-role inserts made on the person's behalf. */
export async function workspaceId() {
  const actor = currentActor();
  if (actor) return actor.workspaceId;
  return (await requireWorkspace()).current.id;
}
