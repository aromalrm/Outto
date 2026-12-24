import "server-only";
import type { createAdminClient } from "@/lib/supabase/server";
import { getChat, getEmail, listChatMessages, listChats, listEmails, type UnipileEmail } from "@/lib/unipile";
import { emailChatKey, emailText, stripQuoted, type EmailEvent, type LinkedinEvent } from "./parse";

type Db = ReturnType<typeof createAdminClient>;

export type IngestResult =
  | { status: "recorded" | "duplicate"; inbound: boolean; messageId: string; conversationId: string }
  | { status: "ignored"; reason: string };

type SenderRow = { id: string; workspace_id: string; channel: "linkedin" | "email"; handle: string | null; unipile_account_id: string | null; provider_user_id: string | null };

async function senderByAccount(db: Db, accountId: string): Promise<SenderRow | null> {
  const { data } = await db
    .from("sender_accounts")
    .select("id, workspace_id, channel, handle, unipile_account_id, provider_user_id")
    .eq("unipile_account_id", accountId)
    .maybeSingle();
  return (data as SenderRow | null) ?? null;
}

// leads are matched only inside the sender's own workspace
async function leadByProviderIds(db: Db, ws: string, ids: string[]) {
  if (!ids.length) return null;
  const { data } = await db.from("leads").select("id, linkedin_provider_id").eq("workspace_id", ws).in("linkedin_provider_id", ids).limit(2);
  return data?.length === 1 ? data[0] : null;
}

async function leadsByEmails(db: Db, ws: string, emails: string[]) {
  const list = [...new Set(emails.map((e) => e.toLowerCase()).filter(Boolean))];
  if (!list.length) return new Map<string, string>();
  const { data } = await db.from("leads").select("id, email").eq("workspace_id", ws).in("email", list);
  return new Map((data ?? []).filter((l) => l.email).map((l) => [l.email!.toLowerCase(), l.id]));
}

async function record(
  db: Db,
  a: {
    senderId: string;
    leadId: string;
    channel: "linkedin" | "email";
    chatKey: string;
    subject?: string | null;
    providerMessageId: string;
    inbound: boolean;
    body: string;
    sentAt: string;
    senderName?: string | null;
    raw?: Record<string, unknown> | null;
    fromOutto?: boolean;
  },
): Promise<IngestResult> {
  const { data, error } = await db.rpc("record_message", {
    p_sender: a.senderId,
    p_lead: a.leadId,
    p_channel: a.channel,
    p_chat_key: a.chatKey,
    p_subject: a.subject ?? null,
    p_provider_message_id: a.providerMessageId,
    p_direction: a.inbound ? "inbound" : "outbound",
    p_body: a.body,
    p_sent_at: a.sentAt,
    p_sender_name: a.senderName ?? null,
    p_raw: a.raw ?? null,
    p_from_outto: a.fromOutto ?? false,
  });
  if (error) throw new Error(`record_message: ${error.message}`);
  const row = (data as { conversation_id: string; message_id: string; inserted: boolean; is_reply: boolean }[])[0];
  // `inbound` means a new reply that needs labeling and a draft; older history and late arrivals are stored only
  return { status: row.inserted ? "recorded" : "duplicate", inbound: a.inbound && row.is_reply, messageId: row.message_id, conversationId: row.conversation_id };
}

/** Records a message Outto itself just sent (called by the scheduler and the inbox). */
export function recordSent(
  db: Db,
  a: { senderId: string; leadId: string; channel: "linkedin" | "email"; chatKey: string; subject?: string | null; providerMessageId: string | null; body: string },
) {
  return record(db, {
    ...a,
    providerMessageId: a.providerMessageId ?? `outto:${crypto.randomUUID()}`,
    inbound: false,
    sentAt: new Date().toISOString(),
    fromOutto: true,
  });
}

// ---------------------------------------------------------------- LinkedIn

const IGNORE_FOR_MS = 24 * 3600_000;

/** Group chats and chats with people who aren't leads, remembered for a day to save Unipile lookups. */
async function recentlyIgnored(db: Db, senderId: string, chatId: string) {
  const { data } = await db.from("inbox_ignored_chats").select("reason, checked_at").eq("sender_id", senderId).eq("chat_id", chatId).maybeSingle();
  return data && Date.now() - new Date(data.checked_at).getTime() < IGNORE_FOR_MS ? data.reason : null;
}
async function ignore(db: Db, senderId: string, chatId: string, reason: string): Promise<IngestResult> {
  await db.from("inbox_ignored_chats").upsert({ sender_id: senderId, chat_id: chatId, reason, checked_at: new Date().toISOString() });
  return { status: "ignored", reason };
}

export async function ingestLinkedin(db: Db, e: LinkedinEvent): Promise<IngestResult> {
  const sender = await senderByAccount(db, e.accountId);
  if (!sender || sender.channel !== "linkedin") return { status: "ignored", reason: "unknown sender" };
  const own = sender.provider_user_id;
  const fromMe = e.fromMe ?? (own && e.senderProviderId ? e.senderProviderId === own : null);
  let others = e.otherProviderIds.filter((id) => id !== own);

  // a chat we already hold is one-to-one with a lead
  const { data: conv } = await db.from("conversations").select("lead_id").eq("unipile_chat_id", e.chatId).maybeSingle();
  let lead: { id: string; linkedin_provider_id: string | null } | null = null;
  if (others.length <= 1) {
    const candidates = fromMe ? others : [...new Set([e.senderProviderId, ...others].filter((x): x is string => !!x && x !== own))];
    lead = await leadByProviderIds(db, sender.workspace_id, candidates);
  }
  if (!lead && conv?.lead_id) lead = { id: conv.lead_id, linkedin_provider_id: null };

  if (!lead || (others.length > 1 && !conv)) {
    const cached = await recentlyIgnored(db, sender.id, e.chatId);
    if (cached) return { status: "ignored", reason: cached };
    // the payload can't settle it (e.g. it left out the account's own id): ask Unipile about the chat
    const chat = await getChat(e.chatId).catch(() => null);
    if (!chat) return { status: "ignored", reason: others.length > 1 ? "group chat" : "not a lead" };
    if (chat.type === 1) return ignore(db, sender.id, e.chatId, "group chat");
    const counterpart = chat.attendee_provider_id ?? null;
    if (counterpart) {
      if (!own) {
        // one-to-one, so the other id in the payload is the account's own: remember it
        const mine = [e.senderProviderId, ...e.otherProviderIds].find((id) => id && id !== counterpart);
        if (mine) await db.from("sender_accounts").update({ provider_user_id: mine }).eq("id", sender.id);
      }
      others = [counterpart];
      lead ??= await leadByProviderIds(db, sender.workspace_id, [counterpart]);
    }
  }
  if (!lead) return ignore(db, sender.id, e.chatId, "not a lead");

  const inbound = fromMe === null ? !!e.senderProviderId && e.senderProviderId === lead.linkedin_provider_id : !fromMe;
  return record(db, {
    senderId: sender.id,
    leadId: lead.id,
    channel: "linkedin",
    chatKey: e.chatId,
    providerMessageId: e.messageId,
    inbound,
    body: e.text || "[attachment]",
    sentAt: e.sentAt,
    senderName: inbound ? e.senderName : null,
  });
}

// ---------------------------------------------------------------- email

export async function ingestEmail(db: Db, e: EmailEvent): Promise<IngestResult> {
  // sent through the API: that's Outto, which records its own sends
  if (e.event === "mail_sent" && e.origin === "unipile") return { status: "ignored", reason: "sent by Outto" };
  const sender = await senderByAccount(db, e.accountId);
  if (!sender || sender.channel !== "email") return { status: "ignored", reason: "unknown sender" };
  const inbound = e.event === "mail_received";
  const self = sender.handle?.toLowerCase();
  const counterpart = inbound ? (e.from && e.from.email !== self ? [e.from.email] : []) : e.to.filter((t) => t !== self);
  const leads = await leadsByEmails(db, sender.workspace_id, counterpart);
  const leadId = counterpart.map((c) => leads.get(c)).find(Boolean);
  if (!leadId) return { status: "ignored", reason: "not a lead" };

  return record(db, {
    senderId: sender.id,
    leadId,
    channel: "email",
    chatKey: emailChatKey(sender.id, leadId),
    subject: e.subject.replace(/^(\s*(re|aw|sv|fwd?)\s*:\s*)+/i, "").trim() || null,
    providerMessageId: e.emailId,
    inbound,
    body: stripQuoted(e.text) || "(empty email)",
    sentAt: e.sentAt,
    senderName: inbound ? e.from?.name ?? null : null,
    raw: { subject: e.subject },
  });
}

function emailEventOf(m: UnipileEmail, event: EmailEvent["event"]): EmailEvent {
  return {
    kind: "email",
    event,
    accountId: m.account_id,
    emailId: m.id,
    subject: m.subject ?? "",
    text: emailText(m.body_plain ?? "", m.body ?? ""),
    sentAt: new Date(m.date).toISOString(),
    from: m.from_attendee?.identifier ? { email: m.from_attendee.identifier.toLowerCase(), name: m.from_attendee.display_name ?? null } : null,
    to: (m.to_attendees ?? []).map((a) => a.identifier.toLowerCase()),
    origin: m.origin ?? null,
  };
}

// ---------------------------------------------------------------- sync (fallback for missed webhooks)

export type SyncReport = { senders: number; recorded: number; inbound: string[]; errors: string[] };

const SYNC_EVERY_MS = 5 * 60_000;
const FIRST_SYNC_MS = 3 * 86_400_000;
const OVERLAP_MS = 10 * 60_000;

/** Pulls recent LinkedIn chats and emails for senders not synced in the last five minutes. */
export async function syncInboxes(db: Db, opts: { now?: Date; maxSenders?: number; budgetMs?: number } = {}): Promise<SyncReport> {
  const now = opts.now ?? new Date();
  // stop starting senders well before the function's time limit, so each finished one saves its sync time
  const stopAt = Date.now() + (opts.budgetMs ?? 150_000);
  const report: SyncReport = { senders: 0, recorded: 0, inbound: [], errors: [] };
  const due = new Date(now.getTime() - SYNC_EVERY_MS).toISOString();
  const { data: senders } = await db
    .from("sender_accounts")
    .select("id, workspace_id, channel, handle, unipile_account_id, inbox_synced_at")
    .eq("status", "ok")
    .not("unipile_account_id", "is", null)
    .or(`inbox_synced_at.is.null,inbox_synced_at.lt.${due}`)
    .order("inbox_synced_at", { ascending: true, nullsFirst: true })
    .limit(opts.maxSenders ?? 10);

  for (const s of senders ?? []) {
    if (Date.now() > stopAt) break;
    const since = new Date(s.inbox_synced_at ? new Date(s.inbox_synced_at).getTime() - OVERLAP_MS : now.getTime() - FIRST_SYNC_MS).toISOString();
    report.senders++;
    try {
      const results =
        s.channel === "linkedin" ? await syncLinkedin(db, s.workspace_id, s.unipile_account_id!, since) : await syncEmail(db, s.workspace_id, s.unipile_account_id!, since);
      for (const r of results) {
        if (r.status !== "recorded") continue;
        report.recorded++;
        if (r.inbound) report.inbound.push(r.messageId);
      }
      await db.from("sender_accounts").update({ inbox_synced_at: now.toISOString() }).eq("id", s.id);
    } catch (err) {
      report.errors.push(`sender ${s.id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return report;
}

async function syncLinkedin(db: Db, ws: string, accountId: string, since: string) {
  const out: IngestResult[] = [];
  const chats = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < 4; page++) {
    const res = await listChats({ accountId, after: since, limit: 50, cursor });
    chats.push(...res.items.filter((c) => c.type !== 1 && c.attendee_provider_id));
    cursor = res.cursor;
    if (!cursor) break;
  }
  if (!chats.length) return out;

  const ids = [...new Set(chats.map((c) => c.attendee_provider_id!))];
  const { data: leads } = await db.from("leads").select("id, linkedin_provider_id").eq("workspace_id", ws).in("linkedin_provider_id", ids);
  const known = new Set((leads ?? []).map((l) => l.linkedin_provider_id));
  for (const chat of chats.filter((c) => known.has(c.attendee_provider_id!))) {
    const msgs = await listChatMessages(chat.id, { after: since, limit: 50 });
    // oldest first, so needs_reply ends on the latest message
    for (const m of [...msgs.items].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
      if (m.is_event === 1 || m.is_event === true || m.hidden === 1 || m.hidden === true) continue;
      const fromMe = m.is_sender === 1 || m.is_sender === true;
      out.push(
        await ingestLinkedin(db, {
          kind: "linkedin",
          accountId,
          chatId: chat.id,
          messageId: m.id,
          text: (m.text ?? "").trim(),
          sentAt: new Date(m.timestamp).toISOString(),
          fromMe,
          senderProviderId: fromMe ? null : chat.attendee_provider_id!,
          senderName: null,
          otherProviderIds: [chat.attendee_provider_id!],
        }),
      );
    }
  }
  return out;
}

async function syncEmail(db: Db, ws: string, accountId: string, since: string) {
  const out: IngestResult[] = [];
  for (const role of ["inbox", "sent"] as const) {
    const res = await listEmails({ accountId, role, after: since, limit: 50 });
    const items = role === "sent" ? res.items.filter((m) => m.origin !== "unipile") : res.items;
    const addrs = items.flatMap((m) => (role === "inbox" ? [m.from_attendee?.identifier ?? ""] : (m.to_attendees ?? []).map((a) => a.identifier)));
    const leads = await leadsByEmails(db, ws, addrs);
    for (const m of [...items].sort((a, b) => a.date.localeCompare(b.date))) {
      const who = role === "inbox" ? [m.from_attendee?.identifier ?? ""] : (m.to_attendees ?? []).map((a) => a.identifier);
      if (!who.some((w) => leads.has(w.toLowerCase()))) continue;
      // list items can come without a body
      const full = m.body || m.body_plain ? m : await getEmail(m.id);
      out.push(await ingestEmail(db, emailEventOf({ ...full, account_id: accountId }, role === "inbox" ? "mail_received" : "mail_sent")));
    }
  }
  return out;
}
