"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { SENTIMENT_LABEL, SENTIMENTS, type Sentiment } from "@/lib/ai/sentiment";
import type { ThreadView } from "@/lib/services/inbox";
import { discardReply, sendReply, setBooked, setHandled, setSentiment, writeReply } from "@/lib/services/inbox-actions";
import { MAYBE_SENT } from "@/lib/inbox/parse";
import { relativeTime } from "./bits";

const LINKEDIN_MAX = 8000;

export function ThreadPane({ thread, now }: { thread: ThreadView; now: number }) {
  const router = useRouter();
  const draft = thread.draft;
  const [body, setBody] = useState(draft?.body ?? "");
  const [instruction, setInstruction] = useState("");
  const [rewriting, setRewriting] = useState(false);
  const [error, setError] = useState<string | null>(draft?.error ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // a new or rewritten draft from the server replaces the text, unless the reviewer is mid-edit
  const [seen, setSeen] = useState({ key: draft ? `${draft.id}:${draft.body}` : "", body: draft?.body ?? "" });
  const draftKey = draft ? `${draft.id}:${draft.body}` : "";
  if (draftKey !== seen.key) {
    setSeen({ key: draftKey, body: draft?.body ?? "" });
    if (draft && (!body.trim() || body === seen.body)) setBody(draft.body);
  }

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread.messages.length]);

  // while Claude is reading the newest reply, check back every 15 seconds
  const waiting = thread.ai.status === "pending" && !draft;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => router.refresh(), 15_000);
    return () => clearInterval(t);
  }, [waiting, router]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) =>
    start(async () => {
      setError(null);
      setNotice(null);
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong");
      else {
        if (done) setNotice(done);
        router.refresh();
      }
    });

  // a reply whose send may have gone through needs a deliberate confirm before it goes out again
  const maybeSent = draft?.status === "failed" && !!draft.error?.startsWith(MAYBE_SENT);
  const send = () => {
    if (!body.trim() || pending) return;
    if (maybeSent && !window.confirm(`This reply may already have reached ${thread.lead.name}. Send it again anyway?`)) return;
    const reviewable = draft && (draft.status === "awaiting_review" || draft.status === "failed");
    start(async () => {
      setError(null);
      setNotice(null);
      const r = await sendReply({ conversationId: thread.id, draftId: reviewable ? draft.id : null, body });
      if (!r.ok) {
        setError(r.error);
      } else {
        setBody("");
        setRewriting(false);
        setNotice(r.warning ?? "Sent");
      }
      router.refresh();
    });
  };

  const rewrite = () =>
    run(async () => {
      const r = await writeReply({ conversationId: thread.id, instruction: instruction.trim() || undefined, current: body });
      if (r.ok) {
        setBody(r.body);
        setInstruction("");
        setRewriting(false);
      }
      return r;
    }, draft ? "Rewritten" : "Drafted");

  const blockedReason = thread.lead.suppressed
    ? "This lead asked not to be contacted."
    : thread.sender.status !== "ok"
      ? `${thread.sender.name} isn't connected. Reconnect it under Senders to reply.`
      : null;
  const sending = draft?.status === "sending" || draft?.status === "approved";
  const tooLong = thread.channel === "linkedin" && body.length > LINKEDIN_MAX;
  const lastInbound = [...thread.messages].reverse().find((m) => m.direction === "inbound");

  return (
    <div className="flex h-full flex-col">
      {/* header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-5">
        <div className="min-w-0">
          <Link href={`/leads/${thread.lead.id}`} className="text-[16px] font-semibold hover:underline">
            {thread.lead.name}
          </Link>
          <div className="text-[13px] text-muted">{[thread.lead.title, thread.lead.company, thread.lead.location].filter(Boolean).join(" · ")}</div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-muted">
            <span>{thread.channel === "email" ? "Email" : "LinkedIn"} via {thread.sender.name}</span>
            {thread.campaign && (
              <Link href={`/campaigns/${thread.campaign.id}`} className="link">
                {thread.campaign.name}
              </Link>
            )}
            {thread.lead.linkedinUrl && (
              <a href={thread.lead.linkedinUrl} target="_blank" rel="noreferrer" className="link">
                LinkedIn profile
              </a>
            )}
            {thread.channel === "email" && thread.lead.email && <span>{thread.lead.email}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <select
            aria-label="Label"
            value={thread.sentiment ?? ""}
            disabled={pending}
            onChange={(e) => {
              const s = e.target.value as Sentiment;
              if (s === "opt_out" && !window.confirm(`Mark ${thread.lead.name} as opted out? They won't be contacted again.`)) return;
              run(() => setSentiment({ conversationId: thread.id, sentiment: s }), "Label saved");
            }}
            className="h-8 bg-fill px-2"
          >
            {!thread.sentiment && <option value="">No label yet</option>}
            {SENTIMENTS.map((s) => (
              <option key={s} value={s}>
                {SENTIMENT_LABEL[s]}
              </option>
            ))}
          </select>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setBooked({ conversationId: thread.id, booked: !thread.booked }))}>
            {thread.booked ? "Booked ✓" : "Mark booked"}
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setHandled({ conversationId: thread.id, done: thread.needsReply }), thread.needsReply ? "Marked done" : "Reopened")}>
            {thread.needsReply ? "Done" : "Reopen"}
          </Button>
        </div>
      </div>
      {thread.sentimentReason && (
        <div className="border-b border-line px-5 py-2 text-[13px] text-muted">
          {thread.sentiment && <span className="text-ink">{SENTIMENT_LABEL[thread.sentiment]}: </span>}
          {thread.sentimentReason}
        </div>
      )}

      {/* messages */}
      <div className="max-h-[calc(100vh-520px)] min-h-[160px] flex-1 space-y-3 overflow-y-auto p-5">
        {thread.messages.map((m) => (
          <div key={m.id} className={cn("max-w-[85%]", m.direction === "outbound" ? "ml-auto" : "")}>
            <div className={cn("whitespace-pre-line px-3.5 py-2.5 text-[14px] leading-relaxed", m.direction === "outbound" ? "bg-fill" : "border border-line")}>
              {m.subject && thread.channel === "email" && <div className="mb-1 text-[12px] font-medium text-muted">{m.subject}</div>}
              {m.body}
            </div>
            <div className={cn("mt-1 font-mono text-[11px] text-muted", m.direction === "outbound" && "text-right")}>
              {m.direction === "outbound" ? "You" : thread.lead.name.split(" ")[0]} · {relativeTime(m.sentAt, now)}
              {m.sentiment && m.direction === "inbound" && ` · ${SENTIMENT_LABEL[m.sentiment]}`}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {/* reply */}
      <div className="border-t border-line p-5">
        {blockedReason ? (
          <p className="text-[13px] text-muted">{blockedReason}</p>
        ) : sending ? (
          <p className="text-[13px] text-muted">Sending your reply…</p>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="font-medium">
                {draft ? "Reply drafted by Claude" : waiting ? "Claude is reading the reply…" : "Reply"}
                {thread.channel === "email" && thread.subject && <span className="font-normal text-muted"> · Re: {thread.subject}</span>}
              </span>
              <span className={cn("font-mono text-[11px]", tooLong ? "text-ink" : "text-muted")}>
                {body.length}
                {thread.channel === "linkedin" && ` / ${LINKEDIN_MAX}`}
              </span>
            </div>
            {thread.ai.status === "failed" && !draft && (
              <p className="mb-2 text-[13px] text-muted">Claude couldn&apos;t draft a reply{thread.ai.error ? ` (${thread.ai.error})` : ""}. Write one or try again.</p>
            )}
            <textarea
              ref={bodyRef}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  send();
                }
              }}
              rows={6}
              aria-label="Reply"
              placeholder={lastInbound ? `Reply to ${thread.lead.name.split(" ")[0]}…` : "Write a message…"}
              className="w-full resize-y bg-fill p-3 text-[14px] leading-relaxed outline-none focus:bg-fill-2"
            />
            {draft?.rationale && body === draft.body && <p className="mt-1.5 text-[13px] text-muted">{draft.rationale}</p>}
            {rewriting && (
              <input
                autoFocus
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") rewrite();
                  if (e.key === "Escape") setRewriting(false);
                }}
                placeholder="How should Claude change it? e.g. shorter, suggest Tuesday, answer the pricing question"
                aria-label="Rewrite instruction"
                className="mt-2 h-9 w-full bg-fill px-3 text-[13px] outline-none focus:bg-fill-2"
              />
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={send} disabled={pending || !body.trim() || tooLong}>
                {pending ? "Working…" : "Send"}
              </Button>
              {draft || rewriting ? (
                <Button size="sm" variant="secondary" disabled={pending} onClick={() => (rewriting ? rewrite() : setRewriting(true))}>
                  {rewriting ? "Rewrite now" : "Rewrite"}
                </Button>
              ) : (
                !waiting && (
                  <Button size="sm" variant="secondary" disabled={pending} onClick={rewrite}>
                    Draft with Claude
                  </Button>
                )
              )}
              {(draft?.status === "awaiting_review" || draft?.status === "failed") && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      const r = await discardReply({ draftId: draft.id });
                      if (r.ok) setBody("");
                      return r;
                    }, "Draft discarded")
                  }
                >
                  Discard draft
                </Button>
              )}
              <span className="text-[12px] text-muted">⌘ Enter to send</span>
              {notice && <span className="text-[13px] text-muted">· {notice}</span>}
            </div>
          </>
        )}
        {error && <p className="mt-2 text-[13px] text-ink">{error}</p>}
      </div>
    </div>
  );
}
