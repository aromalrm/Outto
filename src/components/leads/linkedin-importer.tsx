"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { API_LABEL, detectSearchApi, senderSupports } from "@/lib/leads/linkedin-search";
import { importLinkedinPage, startLinkedinImport, type SearchSource } from "@/lib/services/linkedin-import-actions";
import { ErrorNote, ImportProgress, runPages, type Progress } from "./import-progress";
import { cn } from "@/lib/cn";

type Sender = { id: string; name: string; provider: string | null };
type Queued = { id: string; name: string; source: SearchSource };

const STATUS: Record<SearchSource["status"], string> = {
  pending_import: "Queued",
  importing: "In progress",
  paused_daily_limit: "Paused at daily limit",
  done: "Done",
  failed: "Failed",
};

export function LinkedinImporter({ senders, queued, initialUrl = "" }: { senders: Sender[]; queued: Queued[]; initialUrl?: string }) {
  const [senderId, setSenderId] = useState(senders[0]?.id ?? "");
  const [url, setUrl] = useState(initialUrl);
  const [name, setName] = useState("");
  const [max, setMax] = useState(250);
  const [listId, setListId] = useState<string | undefined>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<Progress | null>(null);
  const stop = useRef(false);

  const api = url ? detectSearchApi(url) : null;
  const sender = senders.find((s) => s.id === senderId);
  const unsupported = api && sender && !senderSupports(sender.provider, api);

  function pick(q: Queued) {
    setListId(q.id);
    setUrl(q.source.url ?? "");
    setName(q.name);
    if (q.source.max) setMax(q.source.max);
    if (q.source.sender_id && senders.some((s) => s.id === q.source.sender_id)) setSenderId(q.source.sender_id);
    setState(null);
    setError(null);
  }

  async function run() {
    setError(null);
    setRunning(true);
    stop.current = false;
    try {
      const started = await startLinkedinImport({ senderId, url, max, listId, name: name || "LinkedIn search" });
      if (started.error || !started.listId) throw new Error(started.error ?? "Couldn't start the import.");
      setListId(started.listId);
      let total: number | null = null;
      await runPages(
        async () => {
          const o = await importLinkedinPage(started.listId!);
          total = o.total;
          return { ...o, status: o.status === "pending_import" ? ("importing" as const) : o.status };
        },
        (p) => setState({ ...p, goal: Math.min(max, total ?? max) }),
        () => stop.current,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="mt-8 space-y-10">
      {queued.length > 0 && (
        <section>
          <h2 className="font-mono text-[11px] uppercase text-muted">Searches waiting</h2>
          <ul className="mt-2 divide-y divide-line border-y border-line text-[13px]">
            {queued.map((q) => (
              <li key={q.id} className={cn("flex items-center justify-between gap-4 py-2.5", listId === q.id && "bg-fill")}>
                <div className="min-w-0">
                  <div className="font-medium">{q.name}</div>
                  <div className="truncate font-mono text-[11px] text-muted">{q.source.url}</div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Badge tone={q.source.status === "failed" ? "solid" : "outline"}>{STATUS[q.source.status]}</Badge>
                  {q.source.imported ? <span className="font-mono text-[11px] text-muted">{q.source.imported} pulled</span> : null}
                  <button className="link" onClick={() => pick(q)} disabled={running}>
                    {q.source.cursor ? "Resume" : "Set up"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-4">
        <div>
          <Label htmlFor="url">Search or list URL</Label>
          <Input
            id="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.linkedin.com/sales/search/people?query=…"
            className="font-mono text-[12px]"
            disabled={running}
          />
          <div className="mt-1.5 h-5 text-[12px]">
            {url && !api && <span>That isn&apos;t a LinkedIn people search or lead list URL.</span>}
            {api && <Badge tone="muted">{API_LABEL[api]}</Badge>}
            {unsupported && <span className="ml-2">{sender?.name} doesn&apos;t have {API_LABEL[api!]}. Pick another account.</span>}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <Label htmlFor="sender">Search as</Label>
            <Select id="sender" value={senderId} onChange={(e) => setSenderId(e.target.value)} disabled={running}>
              {senders.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="max">Pull up to</Label>
            <Select id="max" value={max} onChange={(e) => setMax(Number(e.target.value))} disabled={running}>
              {[100, 250, 500, 1000, 2500].map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()} people
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="name">List</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setListId(undefined);
              }}
              placeholder="New list name"
              maxLength={80}
              disabled={running}
            />
          </div>
        </div>
        <p className="text-[12px] text-muted">
          Searches count against the account&apos;s daily allowance (1,000 profiles on LinkedIn, 2,500 on Sales Navigator).
          A big search stops at the limit and can be resumed tomorrow.
        </p>
        <div className="flex items-center gap-3">
          <Button size="lg" onClick={run} disabled={running || !api || !!unsupported || !senderId}>
            {running ? "Importing…" : listId ? "Continue import" : "Start import"}
          </Button>
          {running && (
            <Button variant="secondary" onClick={() => (stop.current = true)}>
              Stop after this page
            </Button>
          )}
        </div>
      </section>

      {state && <ImportProgress state={state} listId={listId} running={running} />}
      <ErrorNote error={error} />
    </div>
  );
}
