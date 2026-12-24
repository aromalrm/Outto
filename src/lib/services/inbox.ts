import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Sentiment } from "@/lib/ai/sentiment";

export type InboxFilter = "needs_reply" | "interested" | "all";

export type InboxRow = {
  id: string;
  channel: "linkedin" | "email";
  sentiment: Sentiment | null;
  needsReply: boolean;
  preview: string | null;
  lastMessageAt: string | null;
  booked: boolean;
  lead: { id: string; name: string; title: string | null; company: string | null } | null;
  sender: string | null;
  campaign: string | null;
};

type ListRow = {
  id: string;
  channel: "linkedin" | "email";
  sentiment: Sentiment | null;
  needs_reply: boolean;
  preview: string | null;
  last_message_at: string | null;
  booked_at: string | null;
  lead: { id: string; full_name: string | null; first_name: string | null; title: string | null; company: { name: string | null } | null } | null;
  sender: { display_name: string | null; handle: string | null } | null;
  campaign: { name: string } | null;
};

const LIST_COLS =
  "id, channel, sentiment, needs_reply, preview, last_message_at, booked_at, lead:leads(id, full_name, first_name, title, company:companies(name)), sender:sender_accounts(display_name, handle), campaign:campaigns(name)";

/** Conversations with at least one reply, newest first. */
export async function loadInbox(f: { filter: InboxFilter; sender?: string; campaign?: string }): Promise<InboxRow[]> {
  const supabase = await createClient();
  let q = supabase.from("conversations").select(LIST_COLS).not("last_inbound_at", "is", null);
  if (f.filter === "needs_reply") q = q.eq("needs_reply", true);
  if (f.filter === "interested") q = q.eq("sentiment", "interested");
  if (f.sender) q = q.eq("sender_id", f.sender);
  if (f.campaign) q = q.eq("campaign_id", f.campaign);
  const { data } = await q.order("last_message_at", { ascending: false, nullsFirst: false }).limit(200);
  return ((data ?? []) as unknown as ListRow[]).map((r) => ({
    id: r.id,
    channel: r.channel,
    sentiment: r.sentiment,
    needsReply: r.needs_reply,
    preview: r.preview,
    lastMessageAt: r.last_message_at,
    booked: !!r.booked_at,
    lead: r.lead ? { id: r.lead.id, name: r.lead.full_name || r.lead.first_name || "Unknown", title: r.lead.title, company: r.lead.company?.name ?? null } : null,
    sender: r.sender?.display_name ?? r.sender?.handle ?? null,
    campaign: r.campaign?.name ?? null,
  }));
}

export async function inboxCounts(f: { sender?: string; campaign?: string }) {
  const supabase = await createClient();
  const base = () => {
    let q = supabase.from("conversations").select("id", { count: "exact", head: true }).not("last_inbound_at", "is", null);
    if (f.sender) q = q.eq("sender_id", f.sender);
    if (f.campaign) q = q.eq("campaign_id", f.campaign);
    return q;
  };
  const [needs, interested, all] = await Promise.all([base().eq("needs_reply", true), base().eq("sentiment", "interested"), base()]);
  return { needs_reply: needs.count ?? 0, interested: interested.count ?? 0, all: all.count ?? 0 };
}

export async function inboxFilters() {
  const supabase = await createClient();
  const [{ data: senders }, { data: campaigns }] = await Promise.all([
    supabase.from("sender_accounts").select("id, display_name, handle, channel").order("display_name"),
    supabase.from("campaigns").select("id, name").neq("status", "draft").order("name"),
  ]);
  return {
    senders: (senders ?? []).map((s) => ({ id: s.id, name: s.display_name ?? s.handle ?? "Sender", channel: s.channel as "linkedin" | "email" })),
    campaigns: campaigns ?? [],
  };
}

export type ThreadView = {
  id: string;
  channel: "linkedin" | "email";
  subject: string | null;
  sentiment: Sentiment | null;
  sentimentReason: string | null;
  needsReply: boolean;
  booked: boolean;
  sender: { name: string; status: string };
  campaign: { id: string; name: string } | null;
  lead: {
    id: string;
    name: string;
    title: string | null;
    company: string | null;
    email: string | null;
    linkedinUrl: string | null;
    location: string | null;
    suppressed: boolean;
  };
  messages: { id: string; direction: "inbound" | "outbound"; body: string; sentAt: string; subject: string | null; sentiment: Sentiment | null }[];
  /** latest inbound message: is Claude still on it, or did it fail? */
  ai: { status: "pending" | "done" | "skipped" | "failed" | null; error: string | null };
  draft: { id: string; status: string; body: string; subject: string | null; rationale: string | null; error: string | null } | null;
};

type ThreadRow = {
  id: string;
  channel: "linkedin" | "email";
  subject: string | null;
  sentiment: Sentiment | null;
  sentiment_reason: string | null;
  needs_reply: boolean;
  booked_at: string | null;
  sender: { display_name: string | null; handle: string | null; status: string } | null;
  campaign: { id: string; name: string } | null;
  lead: {
    id: string;
    full_name: string | null;
    first_name: string | null;
    title: string | null;
    email: string | null;
    linkedin_url: string | null;
    location: string | null;
    company: { name: string | null } | null;
  } | null;
};

export async function loadThread(id: string): Promise<ThreadView | null> {
  const supabase = await createClient();
  const [{ data: c }, { data: msgs }, { data: draft }] = await Promise.all([
    supabase
      .from("conversations")
      .select(
        "id, channel, subject, sentiment, sentiment_reason, needs_reply, booked_at, sender:sender_accounts(display_name, handle, status), campaign:campaigns(id, name), lead:leads(id, full_name, first_name, title, email, linkedin_url, location, company:companies(name))",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase.from("messages").select("id, direction, body, sent_at, subject, sentiment, ai_status, ai_error").eq("conversation_id", id).order("sent_at", { ascending: false }).limit(200),
    supabase
      .from("drafts")
      .select("id, status, body, subject, error, ai_context_snapshot")
      .eq("conversation_id", id)
      .eq("kind", "reply")
      .in("status", ["pending_generation", "awaiting_review", "failed", "approved", "sending"])
      .maybeSingle(),
  ]);
  const row = c as unknown as ThreadRow | null;
  if (!row?.lead) return null;
  // the newest 200, oldest first
  msgs?.reverse();
  const { count: suppressed } = await supabase
    .from("suppressions")
    .select("id", { count: "exact", head: true })
    .eq("lead_id", row.lead.id)
    .in("reason", ["unsubscribed", "complained"]);
  const lastIn = [...(msgs ?? [])].reverse().find((m) => m.direction === "inbound");
  return {
    id: row.id,
    channel: row.channel,
    subject: row.subject,
    sentiment: row.sentiment,
    sentimentReason: row.sentiment_reason,
    needsReply: row.needs_reply,
    booked: !!row.booked_at,
    sender: { name: row.sender?.display_name ?? row.sender?.handle ?? "Sender", status: row.sender?.status ?? "disconnected" },
    campaign: row.campaign,
    lead: {
      id: row.lead.id,
      name: row.lead.full_name || row.lead.first_name || "Unknown",
      title: row.lead.title,
      company: row.lead.company?.name ?? null,
      email: row.lead.email,
      linkedinUrl: row.lead.linkedin_url,
      location: row.lead.location,
      suppressed: (suppressed ?? 0) > 0,
    },
    messages: (msgs ?? []).map((m) => ({
      id: m.id,
      direction: m.direction as "inbound" | "outbound",
      body: m.body ?? "",
      sentAt: m.sent_at,
      subject: m.subject,
      sentiment: m.sentiment as Sentiment | null,
    })),
    ai: { status: (lastIn?.ai_status as ThreadView["ai"]["status"]) ?? null, error: lastIn?.ai_error ?? null },
    draft: draft
      ? {
          id: draft.id,
          status: draft.status,
          body: draft.body,
          subject: draft.subject,
          error: draft.error,
          rationale: (draft.ai_context_snapshot as { rationale?: string } | null)?.rationale ?? null,
        }
      : null,
  };
}
