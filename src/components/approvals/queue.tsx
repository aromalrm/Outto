"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { checkDraft } from "@/lib/ai/context";
import { INVITE_NOTE_MAX } from "@/lib/campaigns/steps";
import type { QueueFilter, QueueItem } from "@/lib/services/approvals";
import { approveDraft, discardDraft, regenerateDraft, writeDraftNow } from "@/lib/services/draft-actions";

type Edit = { body: string; subject: string };

function relative(iso: string | null, now: number) {
  if (!iso) return null;
  const diff = new Date(iso).getTime() - now;
  const h = Math.round(Math.abs(diff) / 3_600_000);
  const label = h < 1 ? "within the hour" : h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
  return diff <= 0 ? (h < 1 ? "due now" : `due ${label} ago`) : h < 1 ? "due within the hour" : `due in ${label}`;
}

const SHORTCUTS = [
  ["A", "approve"],
  ["E", "edit"],
  ["R", "rewrite"],
  ["D", "discard"],
  ["S", "skip"],
  ["J / K", "next / previous"],
] as const;

export function ApprovalQueue({ items: initial, filter, now }: { items: QueueItem[]; filter: QueueFilter; now: number }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [index, setIndex] = useState(0);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [pending, start] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const instructionRef = useRef<HTMLInputElement>(null);

  const item = items[Math.min(index, items.length - 1)];
  const edit = useMemo(() => (item ? (edits[item.id] ?? { body: item.body, subject: item.subject ?? "" }) : null), [item, edits]);
  const liveIssues = useMemo(
    () =>
      item && edit && item.status === "awaiting_review" && (item.stepType === "invite" || item.stepType === "message" || item.stepType === "email")
        ? checkDraft(item.stepType, edit.body, edit.subject)
        : [],
    [item, edit],
  );

  const setEdit = (patch: Partial<Edit>) => item && edit && setEdits((e) => ({ ...e, [item.id]: { ...edit, ...patch } }));
  const go = useCallback((d: number) => {
    setError(null);
    setRewriting(false);
    setIndex((i) => Math.max(0, Math.min(items.length - 1, i + d)));
  }, [items.length]);

  const done = useCallback(
    (id: string, msg: string) => {
      setItems((list) => list.filter((x) => x.id !== id));
      setIndex((i) => Math.max(0, Math.min(i, items.length - 2)));
      setNotice(msg);
      setError(null);
      setRewriting(false);
      if (items.length <= 1) router.refresh();
    },
    [items.length, router],
  );

  const approve = useCallback(() => {
    if (!item || !edit || item.status !== "awaiting_review" || pending) return;
    if (liveIssues.length) return setError(`Fix before approving: ${liveIssues.join(". ")}`);
    start(async () => {
      const r = await approveDraft({ id: item.id, body: edit.body, subject: item.stepType === "email" ? edit.subject : null });
      if (r.ok) done(item.id, `Approved: ${item.lead.name}`);
      else setError(r.error);
    });
  }, [item, edit, liveIssues, pending, done]);

  const discard = useCallback(() => {
    if (!item || pending) return;
    if (!window.confirm(`Discard this draft and stop the sequence for ${item.lead.name}?`)) return;
    start(async () => {
      const r = await discardDraft({ id: item.id });
      if (r.ok) done(item.id, `Discarded, sequence stopped for ${item.lead.name}`);
      else setError(r.error);
    });
  }, [item, pending, done]);

  const apply = (id: string, r: { body?: string; subject?: string | null; rationale?: string; issues?: string[] }, status = "awaiting_review") => {
    setItems((list) => list.map((x) => (x.id === id ? { ...x, status, body: r.body ?? x.body, subject: r.subject ?? x.subject, rationale: r.rationale ?? x.rationale, issues: r.issues ?? [], error: null } : x)));
    setEdits((e) => {
      const next = { ...e };
      delete next[id];
      return next;
    });
  };

  const rewrite = () => {
    if (!item || pending) return;
    const id = item.id;
    start(async () => {
      const r = await regenerateDraft({ id, instruction: instruction.trim() || undefined });
      if (r.ok) {
        apply(id, r);
        setRewriting(false);
        setInstruction("");
        setNotice("Rewritten");
      } else setError(r.error);
    });
  };

  const writeNow = () => {
    if (!item || pending) return;
    const id = item.id;
    start(async () => {
      const r = await writeDraftNow({ id });
      if (r.ok) {
        apply(id, r);
        setNotice(filter === "review" ? "Written" : "Written. It's now under To review.");
      } else setError(r.error);
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT");
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !rewriting) {
        e.preventDefault();
        return approve();
      }
      if (e.key === "Escape") {
        (e.target as HTMLElement).blur?.();
        setRewriting(false);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "j" || k === "s" || e.key === "ArrowDown") go(1);
      else if (k === "k" || e.key === "ArrowUp") go(-1);
      else if (k === "a") approve();
      else if (k === "d") discard();
      else if (k === "e") {
        e.preventDefault();
        bodyRef.current?.focus();
      } else if (k === "r" && item?.mode === "ai" && item.status === "awaiting_review") {
        e.preventDefault();
        setRewriting(true);
        setTimeout(() => instructionRef.current?.focus(), 0);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [approve, discard, go, item, rewriting]);

  if (!item || !edit) {
    return (
      <div className="mt-6 bg-fill p-8 text-center">
        <div className="display text-[22px]">{notice ? "That's the lot" : "All caught up"}</div>
        <p className="mt-1 text-sm text-muted">
          {filter === "review" ? "New drafts appear here when leads reach a message, invite note or email step." : "Nothing here."}
        </p>
      </div>
    );
  }

  const due = relative(item.dueAt, now);
  const limit = item.stepType === "invite" ? INVITE_NOTE_MAX : null;

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <div className="flex items-center gap-3">
          <span className="font-mono">
            {Math.min(index, items.length - 1) + 1} / {items.length}
          </span>
          <button className="link text-muted disabled:opacity-40" onClick={() => go(-1)} disabled={index === 0}>
            Previous
          </button>
          <button className="link text-muted disabled:opacity-40" onClick={() => go(1)} disabled={index >= items.length - 1}>
            Next
          </button>
          {notice && <span className="text-muted">· {notice}</span>}
        </div>
        <div className="hidden items-center gap-3 text-muted md:flex">
          {SHORTCUTS.map(([k, label]) => (
            <span key={k}>
              <kbd className="bg-fill px-1.5 py-0.5 font-mono text-[11px] text-ink">{k}</kbd> {label}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-px bg-line md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* lead context */}
        <section className="space-y-5 bg-paper p-5 text-[13px]">
          <div>
            <Link href={`/leads/${item.lead.id}`} className="text-[16px] font-semibold hover:underline">
              {item.lead.name}
            </Link>
            <div className="text-muted">{[item.lead.title, item.lead.company?.name].filter(Boolean).join(" · ")}</div>
            {item.lead.headline && item.lead.headline !== item.lead.title && <div className="mt-1">{item.lead.headline}</div>}
            <div className="mt-2 flex flex-wrap gap-x-3 text-muted">
              {item.lead.location && <span>{item.lead.location}</span>}
              {item.lead.linkedinUrl && (
                <a href={item.lead.linkedinUrl} target="_blank" rel="noreferrer" className="link">
                  LinkedIn
                </a>
              )}
              {item.lead.email && <span>{item.lead.email}</span>}
            </div>
          </div>

          {item.lead.company && (item.lead.company.industry || item.lead.company.size || item.lead.company.domain) && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted">Company</div>
              <div className="mt-1">
                {[item.lead.company.name, item.lead.company.industry, item.lead.company.size && `${item.lead.company.size} people`, item.lead.company.domain]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
          )}

          {!!item.lead.experience?.length && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted">Experience</div>
              <ul className="mt-1 space-y-0.5">
                {item.lead.experience.map((e, i) => (
                  <li key={i}>
                    {[e.position, e.company].filter(Boolean).join(" at ")}
                    {e.start && <span className="text-muted"> · {e.start}{e.end ? `–${e.end}` : "–now"}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!!item.lead.posts.length && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted">Recent posts</div>
              <ul className="mt-1 space-y-2">
                {item.lead.posts.map((p, i) => (
                  <li key={i} className="border-l-2 border-line pl-3">
                    <p className="line-clamp-4 whitespace-pre-line">{p.text}</p>
                    <div className="mt-0.5 text-muted">
                      {p.date?.slice(0, 10)}
                      {p.repost && " · repost"}
                      {p.url && (
                        <>
                          {" · "}
                          <a href={p.url} target="_blank" rel="noreferrer" className="link">
                            open
                          </a>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* message */}
        <section className="flex flex-col bg-paper p-5">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Badge tone="muted">
              Step {item.stepNumber} of {item.stepCount} · {item.stepLabel}
            </Badge>
            <Link href={`/campaigns/${item.campaign.id}`}>
              <Badge tone="outline">{item.campaign.name}</Badge>
            </Link>
            {item.mode === "template" && <Badge tone="muted">Template</Badge>}
            {due && <span className="text-muted">{due}</span>}
          </div>
          {item.instructions && <p className="mt-2 text-[13px] text-muted">Step instructions: {item.instructions}</p>}

          {item.status === "awaiting_review" ? (
            <>
              {item.stepType === "email" && (
                <input
                  value={edit.subject}
                  onChange={(e) => setEdit({ subject: e.target.value })}
                  aria-label="Subject"
                  placeholder="Subject"
                  className="mt-4 h-10 w-full bg-fill px-3 text-sm font-medium outline-none focus:bg-fill-2"
                />
              )}
              <textarea
                ref={bodyRef}
                value={edit.body}
                onChange={(e) => setEdit({ body: e.target.value })}
                aria-label="Message"
                rows={Math.max(6, Math.min(16, edit.body.split("\n").length + 2))}
                className={cn("mt-2 w-full resize-y bg-fill p-3 text-sm leading-relaxed outline-none focus:bg-fill-2", item.stepType !== "email" && "mt-4")}
              />
              <div className="mt-1 flex justify-between text-[12px] text-muted">
                <span>{item.rationale && <>Why: {item.rationale}</>}</span>
                <span className={cn("font-mono", limit && edit.body.length > limit && "font-semibold text-ink")}>
                  {edit.body.length}
                  {limit ? ` / ${limit}` : ""}
                </span>
              </div>
              {!!liveIssues.length && <p className="mt-2 border-l-2 border-ink pl-3 text-[13px]">{liveIssues.join(". ")}</p>}

              {rewriting && (
                <form
                  className="mt-3 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    rewrite();
                  }}
                >
                  <input
                    ref={instructionRef}
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    placeholder="How should Claude change it? e.g. shorter, mention their post on hiring (optional)"
                    className="h-9 flex-1 bg-fill px-3 text-sm outline-none focus:bg-fill-2"
                  />
                  <Button size="sm" disabled={pending}>
                    {pending ? "Rewriting…" : "Rewrite"}
                  </Button>
                </form>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button onClick={approve} disabled={pending || !!liveIssues.length}>
                  Approve
                </Button>
                {item.mode === "ai" && !rewriting && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setRewriting(true);
                      setTimeout(() => instructionRef.current?.focus(), 0);
                    }}
                    disabled={pending}
                  >
                    Rewrite
                  </Button>
                )}
                <Button variant="ghost" onClick={() => go(1)} disabled={pending || index >= items.length - 1}>
                  Skip
                </Button>
                <button onClick={discard} disabled={pending} className="link ml-auto text-[13px] text-muted">
                  Discard and stop this lead
                </button>
              </div>
            </>
          ) : (
            <div className="mt-4 bg-fill p-4 text-sm">
              {item.status === "pending_generation" ? (
                <p>Claude hasn&apos;t written this one yet. The background job picks it up within a minute or two.</p>
              ) : (
                <p>Claude couldn&apos;t write this draft{item.error ? `: ${item.error}` : "."}</p>
              )}
              <div className="mt-3 flex items-center gap-3">
                <Button size="sm" onClick={writeNow} disabled={pending}>
                  {pending ? "Writing…" : item.status === "failed" ? "Try again" : "Write now"}
                </Button>
                <button onClick={discard} disabled={pending} className="link text-[13px] text-muted">
                  Discard and stop this lead
                </button>
              </div>
            </div>
          )}
          {error && <p className="mt-3 border-l-2 border-ink pl-3 text-[13px]">{error}</p>}
        </section>
      </div>
    </div>
  );
}
