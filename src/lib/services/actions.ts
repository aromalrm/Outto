"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, requireWorkspace } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { SeatError, startConnect } from "@/lib/services/senders";
import { deleteAccount, UnipileError } from "@/lib/unipile";
import { currentActor } from "@/lib/agent/actor";
import { env } from "@/lib/env";

export async function connectSender(form: FormData) {
  const user = await requireUser();
  const channel = z.enum(["linkedin", "email"]).parse(form.get("channel"));
  // only a path inside the app: Unipile sends the person back here after connecting
  const asked = String(form.get("returnTo") || "/senders");
  const returnTo = asked.startsWith("/") && !asked.startsWith("//") && !asked.includes("\\") ? asked : "/senders";
  let url: string;
  try {
    // reconnecting an account that's still here reuses its seat
    const again = z.uuid().safeParse(form.get("reconnect"));
    let reconnect = false;
    if (again.success) {
      const { data: s } = await (await createClient()).from("sender_accounts").select("status").eq("id", again.data).maybeSingle();
      reconnect = !!s && s.status !== "disconnected";
    }
    url = await startConnect(user.id, channel, returnTo, (await requireWorkspace()).current.id, { reconnect });
  } catch (e) {
    const msg = e instanceof UnipileError || e instanceof SeatError ? e.message : "Could not start the connection.";
    const back = new URL(returnTo, "http://x");
    back.searchParams.set("connect_error", msg);
    redirect(back.pathname + back.search);
  }
  redirect(url);
}

/**
 * Disconnects a sender for good: Unipile drops it, its LinkedIn seat is freed, and campaigns stop
 * using it. Its history stays. The owner or an admin can do this.
 */
export async function removeSender(form: FormData) {
  const me = await requireUser();
  if (currentActor()) return;
  const id = z.uuid().parse(form.get("id"));
  const supabase = await createClient();
  const { data: s } = await supabase.from("sender_accounts").select("id, owner_user_id, unipile_account_id").eq("id", id).maybeSingle();
  if (!s || (s.owner_user_id !== me.id && me.role !== "admin")) redirect("/senders?connect_error=" + encodeURIComponent("Only the account's owner or an admin can remove it."));
  if (s.unipile_account_id) {
    try {
      await deleteAccount(s.unipile_account_id);
    } catch (e) {
      redirect("/senders?connect_error=" + encodeURIComponent(e instanceof UnipileError ? e.message : "Unipile didn't remove the account. Try again."));
    }
  }
  const db = env.supabaseServiceKey ? createAdminClient() : supabase;
  await db.from("sender_accounts").update({ status: "disconnected", status_detail: "Removed in Outto", unipile_account_id: null }).eq("id", id);
  if (env.supabaseServiceKey) await db.from("events").insert({ type: "sender.removed", sender_id: id, user_id: me.id });
  revalidatePath("/senders");
  revalidatePath("/", "layout");
}

export async function setSenderPaused(form: FormData) {
  await requireUser();
  const id = z.uuid().parse(form.get("id"));
  const paused = form.get("paused") === "1";
  const supabase = await createClient();
  // pause only a healthy sender, and resume only a paused one: never mark a sender that needs
  // reconnecting as healthy, or the scheduler would send through a broken account
  // (the database refuses a resume while the plan has ended)
  const { error } = await supabase
    .from("sender_accounts")
    .update({ status: paused ? "paused" : "ok" })
    .eq("id", id)
    .eq("status", paused ? "ok" : "paused");
  if (error) redirect("/senders?connect_error=" + encodeURIComponent(error.code === "OT003" ? error.message : "Couldn't change the sender."));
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
