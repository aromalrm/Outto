"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { addToList, removeFromList } from "@/lib/services/lead-actions";
import { checkHubspot, enrichWithApollo } from "@/lib/services/enrich-actions";
import { runClaySubroutine } from "@/lib/services/clay-actions";
import type { LeadRow } from "@/lib/services/leads";

export function LeadsTable({
  rows,
  lists,
  currentList,
  apollo = false,
  hubspot = false,
  clay = [],
}: {
  rows: LeadRow[];
  lists: { id: string; name: string }[];
  currentList?: string;
  apollo?: boolean;
  hubspot?: boolean;
  clay?: { id: string; name: string }[];
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const runOn = (fn: (ids: string[]) => Promise<{ message: string }>) =>
    startTransition(async () => {
      setNotice(null);
      const r = await fn([...selected].slice(0, 100));
      setNotice(r.message);
    });
  const all = rows.length > 0 && selected.size === rows.length;
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const hidden = [...selected].map((id) => <input key={id} type="hidden" name="lead_id" value={id} />);

  return (
    <div className="mt-4">
      <div className="flex h-10 items-center gap-3 border-b border-line text-[13px]">
        {selected.size > 0 ? (
          <>
            <span className="font-mono">{selected.size} selected</span>
            <form action={async (f) => { await addToList(f); setSelected(new Set()); }} className="flex items-center gap-1">
              {hidden}
              <Select name="list_id" className="h-8 w-[180px] text-[13px]" aria-label="List" required defaultValue="">
                <option value="" disabled>
                  Add to list…
                </option>
                {lists.filter((l) => l.id !== currentList).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
              <Button size="sm">Add</Button>
            </form>
            {currentList && (
              <form action={async (f) => { await removeFromList(f); setSelected(new Set()); }}>
                {hidden}
                <input type="hidden" name="list_id" value={currentList} />
                <Button size="sm" variant="secondary">
                  Remove from list
                </Button>
              </form>
            )}
            {apollo && (
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => runOn(enrichWithApollo)}>
                Enrich with Apollo
              </Button>
            )}
            {hubspot && (
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => runOn(checkHubspot)}>
                Check HubSpot
              </Button>
            )}
            {clay.length > 0 && (
              <Select
                aria-label="Send to Clay"
                className="h-8 w-[170px] text-[13px]"
                value=""
                disabled={pending}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id) runOn((ids) => runClaySubroutine({ subroutineId: id, leadIds: ids }));
                }}
              >
                <option value="">Send to Clay…</option>
                {clay.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
            {pending && <span className="font-mono text-[12px] text-muted">Working…</span>}
            <button className="link ml-auto text-muted" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </>
        ) : (
          <span className="text-muted">{notice ?? "Select leads to add them to a list, enrich them (Apollo, Clay) or check them against HubSpot."}</span>
        )}
      </div>
      {notice && selected.size > 0 && <p className="py-2 text-[13px]">{notice}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-muted">
              <th className="w-8 py-2 font-normal">
                <input
                  type="checkbox"
                  aria-label="Select all"
                  checked={all}
                  onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))}
                  className="accent-ink"
                />
              </th>
              <th className="py-2 font-normal">Name</th>
              <th className="py-2 font-normal">Company</th>
              <th className="py-2 font-normal">Email</th>
              <th className="py-2 font-normal">LinkedIn</th>
              <th className="py-2 font-normal">Location</th>
              <th className="py-2 text-right font-normal">Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.id} className={selected.has(r.id) ? "bg-fill" : "hover:bg-fill/60"}>
                <td className="py-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.full_name ?? r.email}`}
                    checked={selected.has(r.id)}
                    onChange={() => toggle(r.id)}
                    className="accent-ink"
                  />
                </td>
                <td className="max-w-[260px] py-2">
                  <Link href={`/leads/${r.id}`} className="flex items-center gap-2 font-medium hover:underline">
                    <span className="truncate">{r.full_name ?? "Unnamed"}</span>
                    {r.suppressed && <Badge tone="outline">Suppressed</Badge>}
                  </Link>
                  <div className="truncate text-muted">{r.title ?? "—"}</div>
                </td>
                <td className="py-2">
                  <div className="truncate">{r.company?.name ?? "—"}</div>
                  <div className="font-mono text-[11px] text-muted">{r.company?.domain ?? ""}</div>
                </td>
                <td className="py-2 font-mono text-[12px]">{r.email ?? <span className="text-faint">—</span>}</td>
                <td className="py-2">
                  {r.linkedin_url ? (
                    <a href={r.linkedin_url} target="_blank" rel="noreferrer" className="link font-mono text-[12px]">
                      {r.linkedin_url.replace("https://www.linkedin.com/in/", "in/")}
                    </a>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </td>
                <td className="max-w-[160px] truncate py-2 text-muted">{r.location ?? "—"}</td>
                <td className="py-2 text-right font-mono text-[11px] uppercase text-muted">{r.source ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
