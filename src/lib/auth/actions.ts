"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { env, supabaseConfigured } from "@/lib/env";

export type AuthState = { error?: string; sent?: string } | undefined;

async function origin() {
  const h = await headers();
  return h.get("origin") ?? env.appUrl;
}

/** Invite-only: allowed if already a member, invited, or nobody has signed up yet. */
async function isAllowed(email: string) {
  const admin = createAdminClient();
  const [{ count: members }, { data: user }, { data: invite }] = await Promise.all([
    admin.from("users").select("id", { count: "exact", head: true }),
    admin.from("users").select("id, active").eq("email", email).maybeSingle(),
    admin.from("invites").select("email").eq("email", email).maybeSingle(),
  ]);
  if (user) return user.active;
  return Boolean(invite) || (members ?? 0) === 0;
}

export async function signInWithEmail(_: AuthState, form: FormData): Promise<AuthState> {
  if (!supabaseConfigured) return { error: "Supabase isn't configured yet. Add the keys from .env.example." };
  const parsed = z.email().safeParse(String(form.get("email") ?? "").trim().toLowerCase());
  if (!parsed.success) return { error: "Enter a valid email address." };
  const email = parsed.data;
  if (!(await isAllowed(email))) return { error: "This email isn't invited yet. Ask an admin for an invite." };

  const supabase = await createClient();
  const next = String(form.get("next") || "/home");
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error) return { error: error.message };
  return { sent: email };
}

export async function signInWithGoogle(form: FormData) {
  if (!supabaseConfigured) redirect("/sign-in?setup=1");
  const supabase = await createClient();
  const next = String(form.get("next") || "/home");
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error || !data.url) redirect(`/sign-in?error=${encodeURIComponent(error?.message ?? "Google sign-in failed")}`);
  redirect(data.url);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/sign-in");
}
