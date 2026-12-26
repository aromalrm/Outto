"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { HEADCOUNT, SENIORITY, describe, isEmpty, type FindFilters, type Headcount, type Picked, type Seniority } from "@/lib/leads/find-leads";
import { senderSupports } from "@/lib/leads/linkedin-search";
import { findFilterOptions, previewFindLeads, startFindLeads, type Preview } from "@/lib/services/lead-source-actions";
import { importLinkedinPage } from "@/lib/services/linkedin-import-actions";
import { ErrorNote, ImportProgress, runPages, type Progress, type SenderOption } from "./import-progress";
import { cn } from "@/lib/cn";

type Api = "classic" | "sales_navigator";

function toggle<T>(arr: T[] | undefined, v: T) {
  const a = arr ?? [];
  return a.includes(v) ? a.filter((x) => x !== v) : [...a, v];
}

/** Type a few letters, pick from what LinkedIn knows: its filters take ids, not text. */
function IdPicker(props: {
  label: string;
  senderId: string;
  api: Api;
  field: "location" | "industry";
  value: Picked[];
  onChange: (v: Picked[]) => void;
  disabled?: boolean;
}) {
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<Picked[]>([]);
  const seq = useRef(0);
  // each lookup is a request made as the LinkedIn member: ask once per term
  const cache = useRef(new Map<string, Picked[]>());
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const key = `${props.senderId}|${props.api}|${props.field}|${term.toLowerCase()}`;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const hit = cache.current.get(key);
      const res = hit ?? (await findFilterOptions({ senderId: props.senderId, api: props.api, field: props.field, q: term }));
      if (!hit) cache.current.set(key, res);
      if (n === seq.current) setOptions(res);
    }, 400);
    return () => clearTimeout(t);
  }, [q, props.senderId, props.api, props.field]);
  const id = `pick-${props.field}`;
  return (
    <div>
      <Label htmlFor={id}>{props.label}</Label>
      <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type to search" disabled={props.disabled || props.value.length >= 10} />
      {q.trim().length >= 2 && options.length > 0 && (
        <ul className="mt-1 divide-y divide-line border border-line text-[13px]">
          {options
            .filter((o) => !props.value.some((v) => v.id === o.id))
            .map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  className="w-full px-3 py-1.5 text-left hover:bg-fill"
                  onClick={() => {
                    props.onChange([...props.value, o]);
                    setQ("");
                    setOptions([]);
                  }}
                >
                  {o.name}
                </button>
              </li>
            ))}
        </ul>
      )}
      {props.value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {props.value.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => props.onChange(props.value.filter((x) => x.id !== v.id))}
              disabled={props.disabled}
              aria-label={`Remove ${v.name}`}
            >
              <Badge tone="outline">{v.name} ×</Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Chips<T extends string | number>(props: { options: [T, string][]; value: T[] | undefined; onChange: (v: T[]) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {props.options.map(([v, label]) => {
        const on = props.value?.includes(v);
        return (
          <button
            key={String(v)}
            type="button"
            aria-pressed={on}
            disabled={props.disabled}
            onClick={() => props.onChange(toggle(props.value, v))}
            className={cn("border px-2.5 py-1 text-[12px]", on ? "border-ink bg-ink text-paper" : "border-line hover:border-ink")}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function FindLeads({ senders }: { senders: SenderOption[] }) {
  const [senderId, setSenderId] = useState(senders[0]?.id ?? "");
  const sender = senders.find((s) => s.id === senderId);
  const navAvailable = !!sender && senderSupports(sender.provider, "sales_navigator");
  const [api, setApi] = useState<Api>(navAvailable ? "sales_navigator" : "classic");
  const [f, setF] = useState<FindFilters>({ network: [2, 3] });
  const [max, setMax] = useState(250);
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listId, setListId] = useState<string>();
  const [state, setState] = useState<Progress | null>(null);
  const stop = useRef(false);

  const useApi: Api = api === "sales_navigator" && navAvailable ? "sales_navigator" : "classic";
  // location and industry ids differ between the two products: drop picks made for the other one
  const [pickedFor, setPickedFor] = useState<Api>(useApi);
  if (pickedFor !== useApi) {
    setPickedFor(useApi);
    setF((x) => ({ ...x, locations: [], industries: [] }));
    setPreview(null);
  }
  const set = (patch: Partial<FindFilters>) => {
    setF((x) => ({ ...x, ...patch }));
    setPreview(null);
  };
  const empty = isEmpty(f);

  async function doPreview() {
    setBusy(true);
    setError(null);
    try {
      const p = await previewFindLeads({ senderId, api: useApi, filters: f });
      setPreview(p);
      if (!p.ok) setError(p.error);
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    setError(null);
    setRunning(true);
    stop.current = false;
    try {
      const started = await startFindLeads({ senderId, api: useApi, filters: f, max, name: name || describe(f) });
      if (started.error || !started.listId) throw new Error(started.error ?? "Couldn't start the import.");
      setListId(started.listId);
      const goal = Math.min(max, preview?.ok && preview.total ? preview.total : max);
      await runPages(
        () => importLinkedinPage(started.listId!).then((o) => ({ ...o, status: o.status === "pending_import" ? "importing" : o.status })),
        (p) => setState({ ...p, goal }),
        () => stop.current,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setRunning(false);
    }
  }

  const disabled = running;
  return (
    <div className="mt-8 space-y-8">
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="fl-sender">Search as</Label>
          <Select
            id="fl-sender"
            value={senderId}
            onChange={(e) => {
              setSenderId(e.target.value);
              setPreview(null);
            }}
            disabled={disabled}
          >
            {senders.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="fl-api">Search with</Label>
          <Select
            id="fl-api"
            value={useApi}
            onChange={(e) => {
              setApi(e.target.value as Api);
            }}
            disabled={disabled}
          >
            <option value="classic">LinkedIn search</option>
            <option value="sales_navigator" disabled={!navAvailable}>
              Sales Navigator{navAvailable ? "" : " (this account doesn't have it)"}
            </option>
          </Select>
        </div>
      </section>

      <section className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="fl-title">Job title</Label>
            <Input id="fl-title" value={f.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="Head of Sales" maxLength={200} disabled={disabled} />
          </div>
          <div>
            <Label htmlFor="fl-kw">Keywords</Label>
            <Input id="fl-kw" value={f.keywords ?? ""} onChange={(e) => set({ keywords: e.target.value })} placeholder="SaaS, fintech…" maxLength={200} disabled={disabled} />
          </div>
          <IdPicker label="Location" senderId={senderId} api={useApi} field="location" value={f.locations ?? []} onChange={(v) => set({ locations: v })} disabled={disabled} />
          <IdPicker label="Industry" senderId={senderId} api={useApi} field="industry" value={f.industries ?? []} onChange={(v) => set({ industries: v })} disabled={disabled} />
        </div>
        <div>
          <Label>Connection</Label>
          <Chips<1 | 2 | 3> options={[[1, "1st"], [2, "2nd"], [3, "3rd+"]]} value={f.network} onChange={(v) => set({ network: v })} disabled={disabled} />
        </div>
        {useApi === "sales_navigator" && (
          <>
            <div>
              <Label>Seniority</Label>
              <Chips<Seniority> options={Object.entries(SENIORITY) as [Seniority, string][]} value={f.seniority} onChange={(v) => set({ seniority: v })} disabled={disabled} />
            </div>
            <div>
              <Label>Company size</Label>
              <Chips<Headcount> options={(Object.keys(HEADCOUNT) as Headcount[]).map((h) => [h, h])} value={f.headcount} onChange={(v) => set({ headcount: v })} disabled={disabled} />
            </div>
            <div>
              <Label>Recent activity</Label>
              <div className="flex flex-wrap gap-5 text-[13px]">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="accent-ink" checked={!!f.postedRecently} onChange={(e) => set({ postedRecently: e.target.checked })} disabled={disabled} />
                  Posted on LinkedIn in the last 30 days
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="accent-ink" checked={!!f.changedJobs} onChange={(e) => set({ changedJobs: e.target.checked })} disabled={disabled} />
                  Changed jobs in the last 90 days
                </label>
              </div>
            </div>
          </>
        )}
        <div className="flex items-center gap-3">
          <Button variant="secondary" onClick={doPreview} disabled={busy || running || empty || !senderId}>
            {busy ? "Searching…" : "Preview"}
          </Button>
          {empty && <span className="text-[12px] text-muted">Add a title, keyword, location or another filter.</span>}
        </div>
      </section>

      {preview?.ok && (
        <section>
          <div className="font-mono text-[11px] uppercase text-muted">
            {preview.total != null ? `${preview.total.toLocaleString()} people match` : "People who match"}
          </div>
          <ul className="mt-2 divide-y divide-line border-y border-line text-[13px]">
            {preview.people.map((p, i) => (
              <li key={i} className="flex justify-between gap-4 py-2">
                <span className="font-medium">{p.name}</span>
                <span className="truncate text-muted">{[p.title, p.location].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="fl-max">Import up to</Label>
              <Select id="fl-max" value={max} onChange={(e) => setMax(Number(e.target.value))} disabled={running}>
                {[100, 250, 500, 1000, 2500].map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString()} people
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="fl-name">New list</Label>
              <Input id="fl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={describe(f)} maxLength={80} disabled={running} />
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Button size="lg" onClick={run} disabled={running || !!listId}>
              {running ? "Importing…" : "Import to list"}
            </Button>
            {running && (
              <Button variant="secondary" onClick={() => (stop.current = true)}>
                Stop after this page
              </Button>
            )}
          </div>
        </section>
      )}

      {state && <ImportProgress state={state} listId={listId} running={running} />}
      <ErrorNote error={error} />
    </div>
  );
}
