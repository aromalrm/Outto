import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { createHostedAuthLink, deleteAccount, getAccount, type UnipileAccount } from "@/lib/unipile";
import { DEFAULT_LIMITS } from "@/lib/limits";
import { billingConfigured, env } from "@/lib/env";

export type Channel = "linkedin" | "email";

export async function listSenders() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sender_accounts")
    .select("*, owner:users!sender_accounts_owner_user_id_fkey(full_name, email)")
    .neq("status", "disconnected")
    .order("created_at");
  if (error) throw error;
  return data;
}

export class SeatError extends Error {}

/** Why this workspace can't connect another LinkedIn account right now, or null. */
export async function seatBlocker(workspaceId: string) {
  const supabase = await createClient();
  // with billing on, LinkedIn accounts need a plan (a trial counts)
  if (billingConfigured) {
    const { data: org } = await supabase.from("organizations").select("plan_status").maybeSingle();
    if (!org || org.plan_status === "none" || org.plan_status === "incomplete") return "Start a plan in Settings → Billing to connect LinkedIn accounts.";
  }
  const { data, error } = await supabase.rpc("seat_blocker", { p_ws: workspaceId });
  if (error) throw error;
  return (data as string | null) ?? null;
}

/** Creates a pending connect request and a Unipile hosted-auth URL for it. */
export async function startConnect(userId: string, channel: Channel, returnTo: string, workspaceId: string, opts: { reconnect?: boolean } = {}) {
  const supabase = await createClient();
  // LinkedIn accounts take a seat; say so before the person goes through LinkedIn's login
  if (channel === "linkedin" && !opts.reconnect) {
    const blocked = await seatBlocker(workspaceId);
    if (blocked) throw new SeatError(blocked);
  }
  const { data: req, error } = await supabase
    .from("connect_requests")
    .insert({ user_id: userId, channel })
    .select("id")
    .single();
  if (error) throw error;

  const notify = new URL("/api/webhooks/unipile", env.appUrl);
  notify.searchParams.set("secret", env.unipileWebhookSecret);
  const back = new URL(returnTo, env.appUrl);
  const success = new URL(back);
  success.searchParams.set("connected", req.id);
  const failure = new URL(back);
  failure.searchParams.set("connect_error", "1");

  const { url } = await createHostedAuthLink({
    providers: channel === "linkedin" ? ["LINKEDIN"] : ["GOOGLE", "OUTLOOK"],
    name: req.id,
    notifyUrl: notify.toString(),
    successUrl: success.toString(),
    failureUrl: failure.toString(),
  });
  return url;
}

function describe(acc: UnipileAccount) {
  const t = acc.type.toUpperCase();
  if (t === "LINKEDIN") {
    const premium = acc.connection_params?.im?.premiumFeatures ?? [];
    const provider = premium.includes("recruiter")
      ? "linkedin_recruiter"
      : premium.includes("sales_navigator")
        ? "linkedin_sales_nav"
        : "linkedin_classic";
    return {
      channel: "linkedin" as const,
      provider,
      handle: acc.connection_params?.im?.publicIdentifier ?? acc.connection_params?.im?.username ?? null,
    };
  }
  return {
    channel: "email" as const,
    provider: t.includes("GOOGLE") ? "gmail" : t.includes("OUTLOOK") ? "outlook" : "imap",
    handle: acc.connection_params?.mail?.username ?? acc.name ?? null,
  };
}

function statusOf(acc: UnipileAccount) {
  const s = acc.sources?.[0]?.status?.toUpperCase();
  if (!s || s === "OK" || s === "RUNNING") return "ok" as const;
  if (s.includes("CREDENTIAL") || s.includes("STOPPED") || s.includes("ERROR")) return "needs_reauth" as const;
  return "connecting" as const;
}

/** Called from the Unipile notify_url callback (service role). Idempotent. */
export async function completeConnect(requestId: string, accountId: string) {
  const admin = createAdminClient();
  const { data: req } = await admin.from("connect_requests").select("*").eq("id", requestId).maybeSingle();
  if (!req) return { ok: false as const, reason: "unknown request" };

  const acc = await getAccount(accountId);
  const d = describe(acc);
  const { data: owner } = await admin.from("users").select("timezone").eq("id", req.user_id).single();

  const { data: same } = await admin.from("sender_accounts").select("id, unipile_account_id").eq("unipile_account_id", accountId).maybeSingle();
  // reconnecting a LinkedIn account or mailbox that's already here (Unipile gives it a new id): keep its row and its seat
  const { data: earlier } = same || !d.handle
    ? { data: null }
    : await admin
        .from("sender_accounts")
        .select("id, unipile_account_id")
        .eq("workspace_id", req.workspace_id)
        .eq("channel", d.channel)
        .eq("handle", d.handle)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  const existing = same ?? earlier;

  const row = {
    owner_user_id: req.user_id,
    channel: d.channel,
    provider: d.provider,
    unipile_account_id: accountId,
    display_name: acc.name ?? d.handle,
    handle: d.handle,
    status: statusOf(acc),
    last_synced_at: new Date().toISOString(),
  };
  const { data: sender, error } = existing
    ? await admin.from("sender_accounts").update(row).eq("id", existing.id).select("id").single()
    : await admin
        .from("sender_accounts")
        .insert({
          ...row,
          // the account joins the workspace the connect was started from
          workspace_id: req.workspace_id,
          limits: DEFAULT_LIMITS[d.channel],
          warmup_started_at: new Date().toISOString(),
          timezone: owner?.timezone ?? "UTC",
        })
        .select("id")
        .single();
  if (error) {
    // no seat left (taken since the connect started): don't keep, or pay for, an account Outto can't use
    if (error.code === "OT001") {
      await deleteAccount(accountId).catch((e) => console.error("couldn't remove unseated Unipile account", accountId, e));
      await admin
        .from("connect_requests")
        .update({ status: "failed", unipile_account_id: accountId, error: error.message, completed_at: new Date().toISOString() })
        .eq("id", requestId);
      return { ok: false as const, reason: error.message };
    }
    throw error;
  }
  // the replaced connection is dead weight at Unipile
  if (existing?.unipile_account_id && existing.unipile_account_id !== accountId) {
    await deleteAccount(existing.unipile_account_id).catch((e) => console.error("couldn't remove replaced Unipile account", e));
  }

  await admin
    .from("connect_requests")
    .update({ status: "connected", unipile_account_id: accountId, completed_at: new Date().toISOString() })
    .eq("id", requestId);
  await admin.from("events").insert({
    type: existing ? "sender.reconnected" : "sender.connected",
    sender_id: sender.id,
    user_id: req.user_id,
    payload: { provider: d.provider },
  });
  return { ok: true as const, senderId: sender.id };
}

/** Account status webhook from Unipile: maps provider status onto sender health. */
export async function updateSenderStatus(accountId: string, message: string) {
  const m = message.toUpperCase();
  const status = m === "OK" || m === "CREATION_SUCCESS" || m === "RECONNECTED" || m === "SYNC_SUCCESS"
    ? "ok"
    : m === "DELETED"
      ? "disconnected"
      : m === "CONNECTING"
        ? "connecting"
        : "needs_reauth";
  const admin = createAdminClient();
  let q = admin
    .from("sender_accounts")
    .update({ status, status_detail: message, last_synced_at: new Date().toISOString() })
    .eq("unipile_account_id", accountId);
  // a healthy report doesn't undo a pause someone chose; a broken account still shows as broken
  if (status === "ok" || status === "connecting") q = q.neq("status", "paused");
  const { error } = await q;
  // a removed account that comes back while every seat is taken stays removed
  if (error && error.code !== "OT001") throw error;
}
