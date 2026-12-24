import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import {
  accountIfReady,
  connectLinkedinCookies,
  createHostedAuthLink,
  deleteAccount,
  getAccount,
  reconnectLinkedinCookies,
  solveLinkedinCheckpoint,
  type AuthOutcome,
  type LinkedinCookies,
  type UnipileAccount,
} from "@/lib/unipile";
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

  const { data: same } = await admin.from("sender_accounts").select("id, unipile_account_id, handle").eq("unipile_account_id", accountId).maybeSingle();
  // a reconnect that signed in as someone else: keep the account as it was
  if (same?.handle && d.handle && !sameHandle(same.handle, d.handle)) {
    const reason = `This is the LinkedIn account ${d.handle}, not ${same.handle}.`;
    await admin.from("connect_requests").update({ status: "failed", error: reason, completed_at: new Date().toISOString() }).eq("id", requestId);
    return { ok: false as const, reason };
  }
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

// ---------------------------------------------------------------- connect from the browser extension

export type CookieConnect =
  | { status: "connected"; senderId: string }
  | { status: "checkpoint"; requestId: string; type: string }
  | { status: "failed"; error: string };

const sameHandle = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** What to tell people about a LinkedIn checkpoint. */
export function checkpointHelp(type: string) {
  const t = type.toUpperCase();
  if (t === "IN_APP_VALIDATION") return "Approve the sign-in in your LinkedIn mobile app, then press Check.";
  if (t === "2FA" || t === "OTP") return "Enter the code LinkedIn sent you.";
  return "LinkedIn wants extra verification. Use Connect LinkedIn on the Senders page instead.";
}

async function afterAuth(requestId: string, out: AuthOutcome): Promise<CookieConnect> {
  const admin = createAdminClient();
  if (out.object === "Checkpoint") {
    await admin.from("connect_requests").update({ unipile_account_id: out.account_id }).eq("id", requestId);
    return { status: "checkpoint", requestId, type: out.checkpoint?.type ?? "UNKNOWN" };
  }
  const done = await completeConnect(requestId, out.account_id);
  return done.ok ? { status: "connected", senderId: done.senderId } : { status: "failed", error: done.reason };
}

/**
 * Connects (or refreshes) a LinkedIn account from the session cookies of the browser the extension
 * runs in. The cookies go straight on to Unipile and are never stored in Outto. When the extension
 * knows which LinkedIn member the browser is signed in as, an account already in this workspace is
 * refreshed in place instead of taking a second seat, and refreshing a different member is refused.
 */
export async function connectWithCookies(input: {
  userId: string;
  workspaceId: string;
  cookies: LinkedinCookies;
  senderId?: string;
  publicIdentifier?: string | null;
}): Promise<CookieConnect> {
  const supabase = await createClient();
  type S = { id: string; channel: string; handle: string | null; unipile_account_id: string | null; status: string };
  let target: S | null = null;
  if (input.senderId) {
    const { data } = await supabase.from("sender_accounts").select("id, channel, handle, unipile_account_id, status").eq("id", input.senderId).maybeSingle<S>();
    if (!data || data.channel !== "linkedin") return { status: "failed", error: "That LinkedIn account isn't in this workspace." };
    // never put an unknown member's session on an existing account
    if (data.handle && !input.publicIdentifier) {
      return { status: "failed", error: `Outto couldn't tell which LinkedIn account this browser is signed in to. Open linkedin.com, make sure you're signed in as ${data.handle}, then retry.` };
    }
    if (input.publicIdentifier && data.handle && !sameHandle(data.handle, input.publicIdentifier)) {
      return { status: "failed", error: `This browser is signed in to LinkedIn as ${input.publicIdentifier}, not ${data.handle}. Sign in to the right account first.` };
    }
    target = data;
  } else if (input.publicIdentifier) {
    const { data } = await supabase
      .from("sender_accounts")
      .select("id, channel, handle, unipile_account_id, status")
      .eq("channel", "linkedin")
      .ilike("handle", input.publicIdentifier)
      .neq("status", "disconnected")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<S>();
    target = data;
  }

  if (!target) {
    const blocked = await seatBlocker(input.workspaceId);
    if (blocked) return { status: "failed", error: blocked };
  }
  const { data: req, error } = await supabase.from("connect_requests").insert({ user_id: input.userId, channel: "linkedin" }).select("id").single();
  if (error) throw error;

  try {
    const out =
      target?.unipile_account_id && target.status !== "disconnected"
        ? await reconnectLinkedinCookies(target.unipile_account_id, input.cookies)
        : await connectLinkedinCookies(input.cookies);
    return await afterAuth(req.id, out);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await createAdminClient().from("connect_requests").update({ status: "failed", error: message.slice(0, 300), completed_at: new Date().toISOString() }).eq("id", req.id);
    console.error("cookie connect failed", message);
    return { status: "failed", error: "LinkedIn didn't accept this session. Sign in to LinkedIn in this browser again, then retry." };
  }
}

/** Continues a connect that stopped at a checkpoint: with a code (2FA, OTP), or a check after approving in the app. */
export async function continueCookieConnect(input: { requestId: string; code?: string }): Promise<CookieConnect> {
  // the request must be one this person started, in this workspace (row-level security)
  const { data: req } = await (await createClient()).from("connect_requests").select("id, status, unipile_account_id").eq("id", input.requestId).maybeSingle();
  if (!req?.unipile_account_id) return { status: "failed", error: "This connection attempt isn't waiting for anything. Start again." };
  if (req.status === "connected") {
    const { data: s } = await createAdminClient().from("sender_accounts").select("id").eq("unipile_account_id", req.unipile_account_id).maybeSingle();
    if (s) return { status: "connected", senderId: s.id };
  }
  try {
    if (input.code) return await afterAuth(req.id, await solveLinkedinCheckpoint(req.unipile_account_id, input.code));
    const acc = await accountIfReady(req.unipile_account_id);
    if (!acc) return { status: "checkpoint", requestId: req.id, type: "IN_APP_VALIDATION" };
    return await afterAuth(req.id, { object: "AccountCreated", account_id: acc.id });
  } catch (err) {
    console.error("checkpoint failed", err instanceof Error ? err.message : err);
    return { status: "failed", error: "LinkedIn didn't accept that. Start again." };
  }
}
