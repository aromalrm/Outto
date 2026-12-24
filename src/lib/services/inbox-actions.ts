"use server";

import { canSee } from "@/lib/services/visible";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { anthropicConfigured, env } from "@/lib/env";
import { SENTIMENTS } from "@/lib/ai/reply-context";
import { DraftGenerationError } from "@/lib/ai/claude";
import { draftReply } from "@/lib/inbox/process";
import { recordSent } from "@/lib/inbox/ingest";
import { MAYBE_SENT } from "@/lib/inbox/parse";
import { replySubject, textToHtml } from "@/lib/scheduler/pure";
import { UnipileError, definitelyNotSent, sendChatMessage, sendEmail } from "@/lib/unipile";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const Id = z.uuid();
const LINKEDIN_MAX = 8000;

function needAdmin(): string | null {
  return env.supabaseServiceKey ? null : "Add SUPABASE_SECRET_KEY to send and draft replies.";
}

/** Approves the reply (edited or not) and sends it now through the conversation's sender. */
/** A Unipile 4xx means the request was refused, so nothing went out. Timeouts, network errors and 5xx are unknown. */
export async function sendReply(input: { conversationId: string; draftId?: string | null; body: string }): Promise<Result<{ warning?: string }>> {
  const me = await requireUser();
  const v = z.object({ conversationId: Id, draftId: Id.nullish(), body: z.string().trim().min(1, "Write a reply first.").max(LINKEDIN_MAX) }).safeParse(input);
  if (!v.success) return { ok: false, error: v.error.issues[0]?.message ?? "Invalid reply" };
  const missing = needAdmin();
  if (missing) return { ok: false, error: missing };
  const { conversationId, draftId, body } = v.data;
  if (!(await canSee("conversations", conversationId))) return { ok: false, error: "Conversation not found." };
  const db = createAdminClient();

  const { data: conv } = await db
    .from("conversations")
    .select("id, channel, unipile_chat_id, subject, lead_id, sender:sender_accounts(id, status, unipile_account_id, signature), lead:leads(id, email, full_name)")
    .eq("id", conversationId)
    .single();
  const sender = conv?.sender as unknown as { id: string; status: string; unipile_account_id: string | null; signature: string | null } | null;
  const lead = conv?.lead as unknown as { id: string; email: string | null; full_name: string | null } | null;
  if (!conv || !sender || !lead) return { ok: false, error: "Conversation not found." };
  if (sender.status !== "ok" || !sender.unipile_account_id) return { ok: false, error: "This sender isn't connected. Reconnect it under Senders." };

  const { count: blocked } = await db.from("suppressions").select("id", { count: "exact", head: true }).eq("lead_id", lead.id).in("reason", ["unsubscribed", "complained"]);
  if (blocked) return { ok: false, error: "This lead asked not to be contacted." };

  // take the reply: an existing draft moves to sending, or a hand-written one is created as sending
  const now = new Date().toISOString();
  let id: string;
  if (draftId) {
    const { data } = await db
      .from("drafts")
      .update({ status: "sending", body, reviewed_by: me.id, reviewed_at: now, error: null })
      .eq("id", draftId)
      .eq("conversation_id", conversationId)
      .in("status", ["awaiting_review", "failed"])
      .select("id")
      .maybeSingle();
    if (!data) return { ok: false, error: "This draft was already sent or replaced. Refresh to see the latest." };
    id = data.id;
  } else {
    // a waiting AI draft gives way to the hand-written reply
    await db.from("drafts").update({ status: "discarded", error: "Replaced by a hand-written reply" }).eq("conversation_id", conversationId).eq("kind", "reply").in("status", ["awaiting_review", "failed"]);
    const { data, error } = await db
      .from("drafts")
      .insert({ kind: "reply", conversation_id: conversationId, body, status: "sending", reviewed_by: me.id, reviewed_at: now, ai_context_snapshot: { mode: "manual" } })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.code === "23505" ? "A reply is already on its way." : error.message };
    id = data.id;
  }

  // 1. send. Only a refusal from Unipile counts as "not sent"; anything else might have gone out.
  let providerMessageId: string | null = null;
  let subject: string | null = null;
  try {
    if (conv.channel === "linkedin") {
      if (!conv.unipile_chat_id) throw new UnipileError(0, "No LinkedIn chat for this conversation.");
      const r = await sendChatMessage(conv.unipile_chat_id, body);
      providerMessageId = r.message_id ?? null;
    } else {
      if (!lead.email) throw new UnipileError(0, "This lead has no email address.");
      const { data: lastIn } = await db
        .from("messages")
        .select("unipile_message_id, subject")
        .eq("conversation_id", conversationId)
        .eq("direction", "inbound")
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      subject = replySubject(conv.subject || lastIn?.subject || "");
      const r = await sendEmail({
        accountId: sender.unipile_account_id,
        to: { email: lead.email, name: lead.full_name },
        subject,
        html: textToHtml(body, sender.signature),
        replyTo: lastIn?.unipile_message_id ?? null,
        trackingKey: `reply:${id}`,
      });
      providerMessageId = r.provider_id ? `sent:${r.provider_id}` : null;
    }
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 400);
    if (definitelyNotSent(err)) {
      await db.from("drafts").update({ status: "awaiting_review", error: message }).eq("id", id);
      revalidatePath("/inbox");
      return { ok: false, error: `Not sent: ${message}` };
    }
    // unknown outcome: park it as failed so it can't go out again without a deliberate confirm
    await db.from("drafts").update({ status: "failed", error: `${MAYBE_SENT}. Check ${conv.channel === "email" ? "the mailbox" : "LinkedIn"} before sending again. (${message})` }).eq("id", id);
    revalidatePath("/inbox");
    return { ok: false, error: `${MAYBE_SENT}: the connection failed before Unipile confirmed it. Check ${conv.channel === "email" ? "the mailbox's Sent folder" : "the LinkedIn chat"} before sending again.` };
  }

  // 2. it went out: mark it sent first, then do the bookkeeping. A failure here never puts the reply back in review.
  await db.from("drafts").update({ status: "sent", subject, error: null }).eq("id", id);
  const problems: string[] = [];
  const step = async (label: string, fn: () => PromiseLike<unknown>) => {
    try {
      await fn();
    } catch (err) {
      problems.push(label);
      console.error(`sendReply ${label} failed`, conversationId, err);
    }
  };
  await step("thread", () => recordSent(db, { senderId: sender.id, leadId: lead.id, channel: conv.channel, chatKey: conv.unipile_chat_id!, subject: conv.subject, providerMessageId, body }));
  await step("status", () => db.from("conversations").update({ needs_reply: false, handled_at: new Date().toISOString(), handled_by: me.id }).eq("id", conversationId).then((r) => { if (r.error) throw r.error; }));
  await step("event", () => db.from("events").insert({ type: "reply.sent", lead_id: lead.id, sender_id: sender.id, user_id: me.id, payload: { conversation_id: conversationId, draft_id: id } }).then((r) => { if (r.error) throw r.error; }));
  revalidatePath("/inbox");
  return { ok: true, ...(problems.length ? { warning: "Sent, but the thread may not show it until the next sync." } : {}) };
}

/** Claude writes a reply now, or rewrites the waiting one with an instruction. */
export async function writeReply(input: { conversationId: string; instruction?: string; current?: string }): Promise<Result<{ body: string; rationale: string }>> {
  await requireUser();
  const v = z.object({ conversationId: Id, instruction: z.string().trim().max(500).optional(), current: z.string().max(10_000).optional() }).safeParse(input);
  if (!v.success) return { ok: false, error: "Invalid request" };
  const missing = needAdmin();
  if (missing) return { ok: false, error: missing };
  if (!anthropicConfigured) return { ok: false, error: "Add ANTHROPIC_API_KEY to draft replies." };
  if (!(await canSee("conversations", v.data.conversationId))) return { ok: false, error: "Conversation not found." };
  try {
    const r = await draftReply(createAdminClient(), v.data.conversationId, { instruction: v.data.instruction || undefined, current: v.data.current });
    revalidatePath("/inbox");
    return r.ok ? { ok: true, body: r.body, rationale: r.rationale } : r;
  } catch (err) {
    return { ok: false, error: err instanceof DraftGenerationError ? err.message : "Claude couldn't write a reply. Try again." };
  }
}

export async function discardReply(input: { draftId: string }): Promise<Result> {
  await requireUser();
  if (!Id.safeParse(input.draftId).success) return { ok: false, error: "Invalid draft" };
  const supabase = await createClient();
  const { data } = await supabase
    .from("drafts")
    .update({ status: "discarded", error: "Discarded in the inbox" })
    .eq("id", input.draftId)
    .eq("kind", "reply")
    .in("status", ["awaiting_review", "failed"])
    .select("id")
    .maybeSingle();
  revalidatePath("/inbox");
  return data ? { ok: true } : { ok: false, error: "This draft was already sent or replaced." };
}

/** Corrects Claude's label. Marking opt-out also suppresses the lead. */
export async function setSentiment(input: { conversationId: string; sentiment: string }): Promise<Result> {
  const me = await requireUser();
  const v = z.object({ conversationId: Id, sentiment: z.enum(SENTIMENTS) }).safeParse(input);
  if (!v.success) return { ok: false, error: "Invalid label" };
  const supabase = await createClient();
  const { data: conv } = await supabase
    .from("conversations")
    .update({ sentiment: v.data.sentiment, sentiment_reason: `Set by ${me.full_name ?? me.email}` })
    .eq("id", v.data.conversationId)
    .select("id, campaign_id, sender_id, lead:leads(id, email, linkedin_url)")
    .single();
  if (!conv) return { ok: false, error: "Conversation not found." };
  const leadRef = conv.lead as unknown as { id: string } | null;
  // a person's label counts like Claude's: HubSpot sync picks it up (events are written by the service role)
  if (env.supabaseServiceKey && leadRef) {
    await createAdminClient()
      .from("events")
      .insert({ type: "reply.labeled", lead_id: leadRef.id, campaign_id: conv.campaign_id, sender_id: conv.sender_id, user_id: me.id, payload: { conversation_id: conv.id, sentiment: v.data.sentiment, source: "manual" } });
  }
  if (v.data.sentiment === "opt_out") {
    const lead = conv.lead as unknown as { id: string; email: string | null; linkedin_url: string | null } | null;
    if (lead) {
      await supabase.from("suppressions").insert({ lead_id: lead.id, email: lead.email, linkedin_url: lead.linkedin_url, reason: "unsubscribed", source: "reply", note: "Marked opt-out in the inbox", created_by: me.id });
      await supabase.from("drafts").update({ status: "discarded", error: "Lead opted out" }).eq("conversation_id", conv.id).eq("kind", "reply").eq("status", "awaiting_review");
      await supabase.from("conversations").update({ needs_reply: false, handled_at: new Date().toISOString(), handled_by: me.id }).eq("id", conv.id);
    }
  }
  revalidatePath("/inbox");
  return { ok: true };
}

/** Done: nothing more to answer. Reopen puts it back under Needs reply. */
export async function setHandled(input: { conversationId: string; done: boolean }): Promise<Result> {
  const me = await requireUser();
  if (!Id.safeParse(input.conversationId).success) return { ok: false, error: "Invalid conversation" };
  const supabase = await createClient();
  await supabase
    .from("conversations")
    .update(input.done ? { needs_reply: false, handled_at: new Date().toISOString(), handled_by: me.id } : { needs_reply: true, handled_at: null, handled_by: null })
    .eq("id", input.conversationId);
  revalidatePath("/inbox");
  return { ok: true };
}

/** Manual meeting tag (the Calendly / Cal.com webhook sets it automatically in a later phase). */
export async function setBooked(input: { conversationId: string; booked: boolean }): Promise<Result> {
  const me = await requireUser();
  if (!Id.safeParse(input.conversationId).success) return { ok: false, error: "Invalid conversation" };
  const supabase = await createClient();
  const { data: conv } = await supabase.from("conversations").select("id, lead_id, campaign_id, sender_id").eq("id", input.conversationId).single();
  if (!conv?.lead_id) return { ok: false, error: "Conversation not found." };
  const now = new Date().toISOString();

  if (input.booked) {
    const { count } = await supabase.from("meetings").select("id", { count: "exact", head: true }).eq("lead_id", conv.lead_id).is("canceled_at", null);
    if (!count) {
      const { data: m, error } = await supabase
        .from("meetings")
        .insert({ lead_id: conv.lead_id, campaign_id: conv.campaign_id, conversation_id: conv.id, source: "manual", created_by: me.id })
        .select("id")
        .single();
      if (error) return { ok: false, error: error.message };
      // events are written by the service role only
      if (env.supabaseServiceKey) {
        await createAdminClient()
          .from("events")
          .insert({ type: "meeting.booked", lead_id: conv.lead_id, campaign_id: conv.campaign_id, sender_id: conv.sender_id, user_id: me.id, payload: { conversation_id: conv.id, meeting_id: m.id, source: "manual" } });
      }
    }
    await supabase.from("conversations").update({ booked_at: now }).eq("lead_id", conv.lead_id).is("booked_at", null);
    // same as a Calendly or Cal.com booking: no more sequence steps for them
    // (the enrollments_end trigger cancels queued tasks and discards open drafts)
    await supabase.from("enrollments").update({ status: "stopped", stop_reason: "booked" }).eq("lead_id", conv.lead_id).in("status", ["active", "waiting"]);
    revalidatePath("/campaigns", "layout");
  } else {
    // "not booked": every live meeting for this lead is called off
    await supabase.from("meetings").update({ canceled_at: now }).eq("lead_id", conv.lead_id).is("canceled_at", null);
    await supabase.from("conversations").update({ booked_at: null }).eq("lead_id", conv.lead_id);
  }
  revalidatePath("/inbox");
  return { ok: true };
}
