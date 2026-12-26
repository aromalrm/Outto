"use client";

import Link from "next/link";
import { cn } from "@/lib/cn";

export type Progress = {
  status: "importing" | "paused_daily_limit" | "done" | "failed" | "pending_import";
  imported: number;
  /** what the import aims for: max, or the post's reaction and comment count */
  goal: number | null;
  added: number;
  review: number;
  suppressed: number;
  usedToday: number;
  cap: number;
};

export const STATUS_LABEL: Record<Progress["status"], string> = {
  pending_import: "Queued",
  importing: "In progress",
  paused_daily_limit: "Paused at daily limit",
  done: "Done",
  failed: "Failed",
};

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type PageLike = {
  ok: boolean;
  error?: string;
  status: Progress["status"];
  imported: number;
  usedToday: number;
  cap: number;
  page?: { inserted: number; updated: number; suppressed: number; review?: number };
};

/**
 * Calls `pull` until the import stops, pausing between pages the way a person would page
 * through results. Reports running totals after each page.
 */
export async function runPages(
  pull: () => Promise<PageLike>,
  onPage: (p: Omit<Progress, "goal">) => void,
  stopped: () => boolean,
) {
  let added = 0;
  let review = 0;
  let suppressed = 0;
  for (;;) {
    const out = await pull();
    const r = out.page?.review ?? 0;
    added += (out.page?.inserted ?? 0) + (out.page?.updated ?? 0) - r;
    review += r;
    suppressed += out.page?.suppressed ?? 0;
    onPage({ status: out.status, imported: out.imported, added, review, suppressed, usedToday: out.usedToday, cap: out.cap });
    if (!out.ok) throw new Error(out.error ?? "Import failed.");
    if (out.status !== "importing" || stopped()) return;
    await sleep(4000 + Math.random() * 4000);
    if (stopped()) return;
  }
}

export function ImportProgress({ state, listId, running }: { state: Progress; listId?: string; running: boolean }) {
  const goal = state.goal && state.goal > 0 ? state.goal : null;
  const filled = goal ? Math.round((Math.min(state.imported, goal) / goal) * 30) : state.status === "done" ? 30 : 0;
  return (
    <section className="bg-fill p-5">
      <div className="flex items-baseline justify-between">
        <div className="display text-[22px]">{STATUS_LABEL[state.status]}</div>
        <div className="font-mono text-[12px] text-muted">
          {state.usedToday.toLocaleString()} / {state.cap.toLocaleString()} today on this account
        </div>
      </div>
      <div className="mt-4 flex gap-[2px]" aria-hidden>
        {Array.from({ length: 30 }, (_, i) => (
          <span key={i} className={cn("h-2 flex-1", i < filled ? "bg-ink" : "bg-paper")} />
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-px bg-line text-[13px] sm:grid-cols-4">
        {[
          ["Pulled", goal ? `${state.imported.toLocaleString()} of ${goal.toLocaleString()}` : state.imported.toLocaleString()],
          ["Added to list", state.added.toLocaleString()],
          ["Waiting for review", state.review.toLocaleString()],
          ["Suppressed", state.suppressed.toLocaleString()],
        ].map(([k, v]) => (
          <div key={k} className="bg-paper p-3">
            <div className="text-muted">{k}</div>
            <div className="mt-1 font-mono text-[18px]">{v}</div>
          </div>
        ))}
      </div>
      {state.review > 0 && (
        <p className="mt-3 text-[12px] text-muted">
          People already in another list or campaign wait on the list for you to add or leave out.
        </p>
      )}
      {listId && !running && (
        <Link href={`/leads?list=${listId}`} className="link mt-4 inline-block text-[13px]">
          Open list
        </Link>
      )}
    </section>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="border-l-2 border-ink pl-3 text-[13px]">
      {error}
    </p>
  );
}

export type SenderOption = { id: string; name: string; provider: string | null };
