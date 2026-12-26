"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { importEngagersPage, importNetworkPage, setFollow } from "@/lib/services/lead-source-actions";
import { importLinkedinPage } from "@/lib/services/linkedin-import-actions";
import { ErrorNote, ImportProgress, STATUS_LABEL, runPages, type Progress } from "./import-progress";

export type WaitingImport = {
  id: string;
  name: string;
  type: "find_leads" | "post_engagers" | "network";
  status: Progress["status"];
  imported: number;
  goal: number | null;
  detail: string;
  following: boolean;
  followUntil: string | null;
};

const PULL = { find_leads: importLinkedinPage, post_engagers: importEngagersPage, network: importNetworkPage } as const;
const KIND = { find_leads: "Find Leads", post_engagers: "Post engagers", network: "Network" } as const;

/** Imports that stopped part way (daily limit, or stopped by hand), and posts being followed. */
export function WaitingImports({ items }: { items: WaitingImport[] }) {
  const router = useRouter();
  const [active, setActive] = useState<string>();
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  if (!items.length) return null;

  async function resume(w: WaitingImport) {
    setActive(w.id);
    setError(null);
    setRunning(true);
    stop.current = false;
    try {
      const pull = PULL[w.type];
      await runPages(
        () => pull(w.id).then((o) => ({ ...o, status: o.status === "pending_import" ? ("importing" as const) : o.status })),
        (p) => setState({ ...p, goal: w.goal }),
        () => stop.current,
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setRunning(false);
    }
  }

  async function follow(w: WaitingImport, on: boolean) {
    const r = await setFollow(w.id, on);
    if (r.error) setError(r.error);
    router.refresh();
  }

  return (
    <section className="mt-8 space-y-4">
      <h2 className="font-mono text-[11px] uppercase text-muted">Imports in progress</h2>
      <ul className="divide-y divide-line border-y border-line text-[13px]">
        {items.map((w) => (
          <li key={w.id} className="flex items-center justify-between gap-4 py-2.5">
            <div className="min-w-0">
              <div className="font-medium">
                {w.name} <span className="font-normal text-muted">· {KIND[w.type]}</span>
              </div>
              <div className="truncate font-mono text-[11px] text-muted">{w.detail}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {w.status !== "done" && <Badge tone={w.status === "failed" ? "solid" : "outline"}>{STATUS_LABEL[w.status]}</Badge>}
              {w.following && (
                <Badge tone="muted">Following{w.followUntil ? ` until ${new Date(w.followUntil).toLocaleDateString()}` : ""}</Badge>
              )}
              <span className="font-mono text-[11px] text-muted">{w.imported.toLocaleString()} pulled</span>
              {w.status !== "done" && (
                <button className="link" onClick={() => resume(w)} disabled={running}>
                  Resume
                </button>
              )}
              {w.type === "post_engagers" && (
                <button className="link text-muted" onClick={() => follow(w, !w.following)} disabled={running}>
                  {w.following ? "Stop following" : "Follow again"}
                </button>
              )}
              {running && active === w.id && (
                <button className="link" onClick={() => (stop.current = true)}>
                  Stop
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {state && active && <ImportProgress state={state} listId={active} running={running} />}
      <ErrorNote error={error} />
    </section>
  );
}
