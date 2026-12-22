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
};

/** Current member profile, or redirect to sign-in. Cached per request. */
export const requireUser = cache(async (): Promise<Profile> => {
  const actor = currentActor();
  if (actor) return actor.user;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/sign-in");
  const { data } = await supabase
    .from("users")
    .select("id, email, full_name, role, timezone, title, onboarding_step, onboarded_at")
    .eq("id", user.id)
    .maybeSingle();
  if (!data) redirect("/sign-in?error=" + encodeURIComponent("This account isn't invited yet."));
  return data as Profile;
});
