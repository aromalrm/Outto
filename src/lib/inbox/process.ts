import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import type { Brief } from "@/lib/campaigns/brief";
import { DraftGenerationError, REPLY_MODEL, SENTIMENT_MODEL, structured } from "@/lib/ai/claude";
import {
  REPLY_SYSTEM,
  SENTIMENT_LABEL,
  SENTIMENT_SYSTEM,
  SENTIMENTS,
  buildReplyPrompt,
  buildSentimentPrompt,
  needsReplyDraft,
  type ReplyContext,
  type Sentiment,
  type ThreadMessage,
} from "@/lib/ai/reply-context";
import { postToSlack, slackEscape } from "@/lib/slack";

type Db = ReturnType<typeof createAdminClient>;

export const MAX_INBOUND_ATTEMPTS = 3;

const SentimentOutput = z.object({
  sentiment: z.enum(SENTIMENTS),
  reason: z.string().describe("One sentence for the team"),
});

const ReplyOutput = z.object({
  subject: z.string().nullable().describe("Always null: replies keep the thread's subject"),
  body: z.string().describe("The reply, plain text"),
  rationale: z.string().describe("One sentence for the reviewer"),
});

type ConvRow = {
  id: string;
  channel: "linkedin" | "email";
  subject: string | null;
  sentiment: Sentiment | null;
  sender_id: string;
  lead: {
    id: string;
    full_name: string | null;
    first_name: string | null;
    title: string | null;
    email: string | null;
    linkedin_url: string | null;
    properties: Record<string, unknown> | null;
    company: { name: string | null } | null;
  } | null;
  campaign: { id: string; name: string; brief: Brief | null } | null;
  sender: { display_name: string | null; owner: { full_name: string | null } | null } | null;
};

/** Thread, lead, campaign brief and sender for one conversation. */
export async function loadReplyContext(db: Db, conversationId: string): Promise<{ conv: ConvRow; ctx: ReplyContext }> {
  const [{ data: conv }, { data: msgs }] = await Promise.all([
    db
      .from("conversations")
      .select(
        "id, channel, subject, sentiment, sender_id, lead:leads(id, full_name, first_name, title, email, linkedin_url, properties, company:companies(name)), campaign:campaigns(id, name, brief), sender:sender_accounts(display_name, owner:users!sender_accounts_owner_user_id_fkey(full_name))",
      )
      .eq("id", conversationId)
      .single(),
    db.from("messages").select("direction, body, sent_at, subject").eq("conversation_id", conversationId).order("sent_at", { ascending: false }).limit(12),
  ]);
  const c = conv as unknown as ConvRow | null;
  if (!c?.lead) throw new DraftGenerationError("Conversation or lead not found", false);
  const thread = ((msgs ?? []) as ThreadMessage[]).reverse();
  return {
    conv: c,
    ctx: {
      channel: c.channel,
      brief: c.campaign?.brief ?? {},
      campaignName: c.campaign?.name ?? null,
      sender: { name: c.sender?.owner?.full_name ?? c.sender?.display_name ?? null },
      lead: {
        full_name: c.lead.full_name,
        first_name: c.lead.first_name,
        title: c.lead.title,
        company: c.lead.company?.name ?? null,
        headline: (c.lead.properties?.headline as string | undefined) ?? null,
      },
      thread,
      sentiment: c.sentiment,
      subject: c.subject,
    },
  };
}

export async function classifyReply(ctx: ReplyContext) {
  const { out, model } = await structured({
    model: SENTIMENT_MODEL,
    system: SENTIMENT_SYSTEM,
    prompt: buildSentimentPrompt(ctx),
    schema: SentimentOutput,
    effort: "low",
    maxTokens: 2000,
    timeoutMs: 30_000,
  });
  return { sentiment: out.sentiment, reason: out.reason.trim(), model };
}

export async function writeReply(ctx: ReplyContext) {
  const { out, model, usage } = await structured({
    model: REPLY_MODEL,
    system: REPLY_SYSTEM,
    prompt: buildReplyPrompt(ctx),
    schema: ReplyOutput,
    effort: "medium",
    timeoutMs: 60_000,
  });
  return { body: out.body.trim(), rationale: out.rationale.trim(), model, usage };
}

/**
 * Writes (or rewrites) the conversation's reply draft and stores it for review.
 * A newer draft replaces one still waiting; an approved or sending draft is left alone.
 */
export async function draftReply(db: Db, conversationId: string, opts: { instruction?: string; current?: string; messageId?: string; ctx?: ReplyContext } = {}) {
  const ctx = opts.ctx ?? (await loadReplyContext(db, conversationId)).ctx;
  const { data: live } = await db
    .from("drafts")
    .select("id, status, body")
    .eq("conversation_id", conversationId)
    .eq("kind", "reply")
    .in("status", ["pending_generation", "awaiting_review", "failed", "approved", "sending"])
    .maybeSingle();
  if (live && (live.status === "approved" || live.status === "sending")) {
    return { ok: false as const, error: "A reply is already on its way." };
  }
  // rewrite what's in the composer now, edits included, not the stored copy
  const previous = opts.current?.trim() || live?.body;
  if (opts.instruction && previous) ctx.feedback = { previous, instruction: opts.instruction };

  const out = await writeReply(ctx);
  const subject = ctx.channel === "email" && ctx.subject ? `Re: ${ctx.subject}` : null;
  const snapshot = { mode: "ai", rationale: out.rationale, sentiment: ctx.sentiment ?? null, message_id: opts.messageId ?? null, instruction: opts.instruction ?? null, usage: out.usage, generated_at: new Date().toISOString() };

  if (live) {
    const { data } = await db
      .from("drafts")
      .update({ body: out.body, subject, model: out.model, status: "awaiting_review", error: null, ai_context_snapshot: snapshot })
      .eq("id", live.id)
      .in("status", ["pending_generation", "awaiting_review", "failed"])
      .select("id")
      .maybeSingle();
    if (data) return { ok: true as const, id: data.id, body: out.body, subject, rationale: out.rationale };
  }
  const { data, error } = await db
    .from("drafts")
    .insert({ kind: "reply", conversation_id: conversationId, body: out.body, subject, model: out.model, status: "awaiting_review", ai_context_snapshot: snapshot })
    .select("id")
    .single();
  if (error) return { ok: false as const, error: error.code === "23505" ? "Claude is already writing this reply. It will appear in a moment." : error.message };
  return { ok: true as const, id: data.id, body: out.body, subject, rationale: out.rationale };
}

async function alertInterested(conv: ConvRow, reason: string, preview: string) {
  const name = conv.lead?.full_name || conv.lead?.first_name || "A lead";
  const who = [conv.lead?.title, conv.lead?.company?.name].filter(Boolean).join(", ");
  const link = `${env.appUrl.replace(/\/$/, "")}/inbox?c=${conv.id}`;
  const via = conv.channel === "email" ? "email" : "LinkedIn";
  const text = `Interested reply from ${name}${who ? ` (${who})` : ""} on ${via}`;
  const quote = slackEscape(preview.length > 400 ? `${preview.slice(0, 400)}…` : preview).replace(/\n/g, "\n>");
  await postToSlack(text, [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*${slackEscape(text)}*${conv.campaign ? ` · ${slackEscape(conv.campaign.name)}` : ""}\n>${quote}\n_${slackEscape(reason)}_`,
      },
    },
    { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open in Outto" }, url: link }] },
  ]);
}

export type ProcessResult = "done" | "skipped" | "retry" | "failed" | "gone";

/**
 * For one new inbound message: label it, suppress on opt-out, alert Slack on interest,
 * and draft a reply. Only the newest unprocessed message in a conversation is worked on.
 */
export async function processInbound(db: Db, messageId: string, attempts = 1): Promise<ProcessResult> {
  const { data: msg } = await db.from("messages").select("id, conversation_id, body, sent_at, ai_status").eq("id", messageId).maybeSingle();
  if (!msg || msg.ai_status !== "pending") return "gone";

  const { count: newer } = await db
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", msg.conversation_id)
    .eq("direction", "inbound")
    .gt("sent_at", msg.sent_at);
  if (newer) {
    await db.from("messages").update({ ai_status: "skipped" }).eq("id", msg.id);
    return "skipped";
  }

  try {
    const { conv, ctx } = await loadReplyContext(db, msg.conversation_id);
    const label = await classifyReply(ctx);
    const wasInterested = conv.sentiment === "interested";
    await db.from("messages").update({ sentiment: label.sentiment }).eq("id", msg.id);
    await db
      .from("conversations")
      .update({
        sentiment: label.sentiment,
        sentiment_reason: label.reason,
        // nothing to answer for an automatic reply or an opt-out
        ...(needsReplyDraft(label.sentiment) ? {} : { needs_reply: false, handled_at: new Date().toISOString() }),
      })
      .eq("id", conv.id);
    await db.from("events").insert({
      type: "reply.labeled",
      lead_id: conv.lead!.id,
      campaign_id: conv.campaign?.id ?? null,
      sender_id: conv.sender_id,
      payload: { conversation_id: conv.id, sentiment: label.sentiment, model: label.model },
    });

    if (label.sentiment === "opt_out") {
      await db.from("suppressions").insert({
        lead_id: conv.lead!.id,
        email: conv.lead!.email,
        linkedin_url: conv.lead!.linkedin_url,
        reason: "unsubscribed",
        source: "reply",
        note: `Asked not to be contacted (${conv.channel}): ${label.reason}`.slice(0, 500),
      });
      await db.from("drafts").update({ status: "discarded", error: "Lead opted out" }).eq("conversation_id", conv.id).eq("kind", "reply").in("status", ["pending_generation", "awaiting_review"]);
    }
    if (label.sentiment === "interested" && !wasInterested) {
      await alertInterested(conv, label.reason, msg.body ?? "").catch((err) => console.error("slack alert failed", err));
    }
    if (needsReplyDraft(label.sentiment)) {
      const r = await draftReply(db, conv.id, { messageId: msg.id, ctx: { ...ctx, sentiment: label.sentiment } });
      if (!r.ok) console.warn(`reply draft skipped for ${conv.id}: ${r.error}`);
    }
    await db.from("messages").update({ ai_status: "done", ai_error: null }).eq("id", msg.id);
    return "done";
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    const retryable = err instanceof DraftGenerationError ? err.retryable : true;
    if (!retryable || attempts >= MAX_INBOUND_ATTEMPTS) {
      await db.from("messages").update({ ai_status: "failed", ai_error: message }).eq("id", msg.id);
      return "failed";
    }
    // the 5-minute lease doubles as the retry delay
    await db.from("messages").update({ ai_error: message }).eq("id", msg.id);
    return "retry";
  }
}

/** Worst case for one message: sentiment (2 × 30s) and a reply (2 × 60s), plus database calls. */
const WORST_MESSAGE_MS = 200_000;

export type InboundReport = { claimed: number; done: number; skipped: number; retrying: number; failed: number; released: number; errors: string[] };

/** Processes waiting inbound messages within the time budget. */
export async function runInboundWorker(opts: { limitMs?: number; batch?: number } = {}): Promise<InboundReport> {
  const started = Date.now();
  const lastStart = started + (opts.limitMs ?? 290_000) - WORST_MESSAGE_MS;
  const db = createAdminClient();
  const report: InboundReport = { claimed: 0, done: 0, skipped: 0, retrying: 0, failed: 0, released: 0, errors: [] };

  while (Date.now() < lastStart) {
    const { data, error } = await db.rpc("claim_pending_inbound", { p_limit: opts.batch ?? 4 });
    if (error) {
      report.errors.push(`claim: ${error.message}`);
      break;
    }
    const rows = (data ?? []) as { id: string; conversation_id: string; ai_attempts: number }[];
    if (!rows.length) break;
    report.claimed += rows.length;
    await Promise.all(
      rows.map(async (r) => {
        if (Date.now() >= lastStart) {
          await db.from("messages").update({ ai_leased_at: null, ai_attempts: Math.max(0, r.ai_attempts - 1) }).eq("id", r.id);
          report.released++;
          return;
        }
        const res = await processInbound(db, r.id, r.ai_attempts).catch((err) => {
          report.errors.push(`message ${r.id}: ${err instanceof Error ? err.message : err}`);
          return "retry" as const;
        });
        if (res === "done") report.done++;
        else if (res === "skipped") report.skipped++;
        else if (res === "retry") report.retrying++;
        else if (res === "failed") report.failed++;
      }),
    );
  }
  return report;
}

export { SENTIMENT_LABEL };

/** Takes one message straight after it arrives (webhook or sync), unless the worker already has it. */
export async function processNow(db: Db, messageIds: string[], deadline: number) {
  for (const id of messageIds) {
    if (Date.now() + WORST_MESSAGE_MS > deadline) return;
    const leaseFree = new Date(Date.now() - 5 * 60_000).toISOString();
    const { data: row } = await db.from("messages").select("ai_attempts").eq("id", id).maybeSingle();
    if (!row) continue;
    const { data } = await db
      .from("messages")
      .update({ ai_leased_at: new Date().toISOString(), ai_attempts: row.ai_attempts + 1 })
      .eq("id", id)
      .eq("ai_status", "pending")
      .eq("ai_attempts", row.ai_attempts)
      .or(`ai_leased_at.is.null,ai_leased_at.lt.${leaseFree}`)
      .select("ai_attempts")
      .maybeSingle();
    if (data) await processInbound(db, id, data.ai_attempts).catch((err) => console.error("inbound processing failed", id, err));
  }
}
