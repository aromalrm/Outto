"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { API_LABEL, detectSearchApi, senderSupports } from "@/lib/leads/linkedin-search";
import { importLinkedinPage, startLinkedinImport, type PageOutcome, type SearchSource } from "@/lib/services/linkedin-import-actions";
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function LinkedinImporter({ senders, queued, initialUrl = "" }: { senders: Sender[]; queued: Queued[]; initialUrl?: string }) {
  const [senderId, setSenderId] = useState(senders[0]?.id ?? "");
  const [url, setUrl] = useState(initialUrl);
  const [name, setName] = useState("");
  const [max, setMax] = useState(250);
  const [listId, setListId] = useState<string | undefined>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<(PageOutcome & { added: number; suppressed: number }) | null>(null);
  const stop = useRef(false);

  const api = url ? detectSearchApi(url) : null;
  const sender = senders.find((s) => s.id === senderId);
  const unsupported = api && sender && !senderSupports(sender.provider, api);

  function pick(q: Queued) {
    setListId(q.id);
    setUrl(q.source.url);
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
      let added = 0;
      let suppressed = 0;
      for (;;) {
        const out = await importLinkedinPage(started.listId);
        added += (out.page?.inserted ?? 0) + (out.page?.updated ?? 0);
        suppressed += out.page?.suppressed ?? 0;
        setState({ ...out, added, suppressed });
        if (!out.ok) throw new Error(out.error ?? "Import failed.");
        if (out.status !== "importing" || stop.current) break;
        // pace requests like a person paging through results
        await sleep(4000 + Math.random() * 4000);
        if (stop.current) break;
      }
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

      {state && (
        <section className="bg-fill p-5">
          <div className="flex items-baseline justify-between">
            <div className="display text-[22px]">{STATUS[state.status]}</div>
            <div className="font-mono text-[12px] text-muted">
              {state.usedToday.toLocaleString()} / {state.cap.toLocaleString()} today on this account
            </div>
          </div>
          <div className="mt-4 flex gap-[2px]" aria-hidden>
            {Array.from({ length: 30 }, (_, i) => (
              <span key={i} className={cn("h-2 flex-1", i < Math.round((state.imported / Math.max(1, Math.min(state.max, state.total ?? state.max))) * 30) ? "bg-ink" : "bg-paper")} />
            ))}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-px bg-line text-[13px]">
            {[
              ["Pulled", `${state.imported.toLocaleString()} of ${Math.min(state.max, state.total ?? state.max).toLocaleString()}`],
              ["In list", state.added.toLocaleString()],
              ["Suppressed", state.suppressed.toLocaleString()],
            ].map(([k, v]) => (
              <div key={k} className="bg-paper p-3">
                <div className="text-muted">{k}</div>
                <div className="mt-1 font-mono text-[18px]">{v}</div>
              </div>
            ))}
          </div>
          {listId && !running && (
            <Link href={`/leads?list=${listId}`} className="link mt-4 inline-block text-[13px]">
              Open list
            </Link>
          )}
        </section>
      )}

      {error && (
        <p role="alert" className="border-l-2 border-ink pl-3 text-[13px]">
          {error}
        </p>
      )}
    </div>
  );
}
