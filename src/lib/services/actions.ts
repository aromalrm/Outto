"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, requireWorkspace } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { startConnect } from "@/lib/services/senders";
import { UnipileError } from "@/lib/unipile";

export async function connectSender(form: FormData) {
  const user = await requireUser();
  const channel = z.enum(["linkedin", "email"]).parse(form.get("channel"));
  // only a path inside the app: Unipile sends the person back here after connecting
  const asked = String(form.get("returnTo") || "/senders");
  const returnTo = asked.startsWith("/") && !asked.startsWith("//") && !asked.includes("\\") ? asked : "/senders";
  let url: string;
  try {
    url = await startConnect(user.id, channel, returnTo);
  } catch (e) {
    const msg = e instanceof UnipileError ? e.message : "Could not start the connection.";
    const back = new URL(returnTo, "http://x");
    back.searchParams.set("connect_error", msg);
    redirect(back.pathname + back.search);
  }
  redirect(url);
}

export async function setSenderPaused(form: FormData) {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const paused = form.get("paused") === "1";
  const supabase = await createClient();
  // pause only a healthy sender, and resume only a paused one: never mark a sender that needs
  // reconnecting as healthy, or the scheduler would send through a broken account
  await supabase
    .from("sender_accounts")
    .update({ status: paused ? "paused" : "ok" })
    .eq("id", id)
    .eq("status", paused ? "ok" : "paused");
  revalidatePath("/senders");
}

export async function inviteMember(_: unknown, form: FormData) {
  const user = await requireUser();
  if (user.role !== "admin") return { error: "Only admins can invite." };
  const email = z.email().safeParse(String(form.get("email") ?? "").trim().toLowerCase());
  if (!email.success) return { error: "Enter a valid email." };
  const role = form.get("role") === "admin" ? "admin" : "member";
  // members open only the workspaces on their invite; default is the one the admin is in
  const picked = form.getAll("workspace").map(String).filter((w) => z.uuid().safeParse(w).success);
  const workspaceIds = picked.length ? picked : [(await requireWorkspace()).current.id];
  const supabase = await createClient();
  const { error } = await supabase.from("invites").upsert({ email: email.data, role, invited_by: user.id, workspace_ids: workspaceIds });
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { ok: `Invited ${email.data}. They can sign in at /sign-in.` };
}

export async function revokeInvite(form: FormData) {
  const user = await requireUser();
  if (user.role !== "admin") return;
  const supabase = await createClient();
  await supabase.from("invites").delete().eq("email", String(form.get("email"))).is("accepted_at", null);
  revalidatePath("/settings");
}
