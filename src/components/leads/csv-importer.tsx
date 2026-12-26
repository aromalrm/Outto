"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import Papa from "papaparse";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { LEAD_FIELDS, guessMapping, toLeadInput, type LeadField, type LeadInput, type Mapping } from "@/lib/leads/normalize";
import { ensureList, finishImport, importBatch, type ImportResult } from "@/lib/services/import-actions";
import { cn } from "@/lib/cn";

const FIELD_LABEL: Record<LeadField, string> = {
  full_name: "Full name",
  first_name: "First name",
  last_name: "Last name",
  title: "Title",
  email: "Email",
  linkedin_url: "LinkedIn URL",
  location: "Location",
  company_name: "Company",
  company_domain: "Company website",
};
const BATCH = 250;
const MAX_ROWS = 20000;

type Parsed = { file: string; headers: string[]; rows: Record<string, string>[] };

export function CsvImporter({ lists, defaultList }: { lists: { id: string; name: string }[]; defaultList?: string }) {
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [listChoice, setListChoice] = useState<string>(defaultList && lists.some((l) => l.id === defaultList) ? defaultList : "new");
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<(ImportResult & { listId: string; invalid: number }) | null>(null);

  const leads = useMemo(() => {
    if (!parsed) return { valid: [] as LeadInput[], invalid: 0 };
    const valid: LeadInput[] = [];
    let invalid = 0;
    for (const r of parsed.rows) {
      const l = toLeadInput(r, mapping);
      if (l) valid.push(l);
      else invalid++;
    }
    return { valid, invalid };
  }, [parsed, mapping]);

  const hasIdentity = Object.values(mapping).some((v) => v === "email" || v === "linkedin_url");

  function onFile(file: File) {
    setError(null);
    setResult(null);
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const headers = (res.meta.fields ?? []).filter(Boolean);
        if (!headers.length) return setError("That file has no header row.");
        if (res.data.length > MAX_ROWS) return setError(`Split the file: at most ${MAX_ROWS.toLocaleString()} rows per import.`);
        setParsed({ file: file.name, headers, rows: res.data });
        setMapping(guessMapping(headers));
        if (!newName) setNewName(file.name.replace(/\.csv$/i, "").slice(0, 80));
      },
      error: (e) => setError(e.message),
    });
  }

  async function run() {
    if (!parsed) return;
    setError(null);
    try {
      const listId = await ensureList(listChoice === "new" ? { name: newName || parsed.file } : { listId: listChoice });
      const totals: ImportResult = { inserted: 0, updated: 0, suppressed: 0, skipped: 0, review: 0 };
      setProgress({ done: 0, total: leads.valid.length });
      for (let i = 0; i < leads.valid.length; i += BATCH) {
        const r = await importBatch(listId, leads.valid.slice(i, i + BATCH));
        totals.inserted += r.inserted;
        totals.updated += r.updated;
        totals.suppressed += r.suppressed;
        totals.skipped += r.skipped;
        totals.review = (totals.review ?? 0) + (r.review ?? 0);
        setProgress({ done: Math.min(i + BATCH, leads.valid.length), total: leads.valid.length });
      }
      await finishImport(listId, { ...totals, file: parsed.file });
      setResult({ ...totals, listId, invalid: leads.invalid });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setProgress(null);
    }
  }

  if (result) {
    return (
      <div className="mt-8 bg-fill p-6">
        <div className="display text-[24px]">Import finished</div>
        <div className="mt-5 grid grid-cols-2 gap-px bg-line sm:grid-cols-5">
          {[
            ["New leads", result.inserted],
            ["Updated", result.updated],
            ["Suppressed", result.suppressed],
            ["Skipped", result.skipped],
            ["Unusable rows", result.invalid],
          ].map(([k, v]) => (
            <div key={k} className="bg-paper p-4">
              <div className="text-[12px] text-muted">{k}</div>
              <div className="mt-1 font-mono text-[24px] leading-none">{v}</div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-[13px] text-muted">
          Suppressed leads are kept in the list but will be skipped when you enroll them in a campaign.
        </p>
        {(result.review ?? 0) > 0 && (
          <p className="mt-2 border-l-2 border-ink pl-3 text-[13px]">
            {result.review} {result.review === 1 ? "person is" : "people are"} already in another list or campaign. They wait on the
            list for you to add or leave out, and aren&apos;t in it until you do.
          </p>
        )}
        <div className="mt-6 flex gap-2">
          <Link href={`/leads?list=${result.listId}`} className="inline-flex h-9 items-center bg-ink px-4 text-sm font-medium text-paper">
            Open list
          </Link>
          <Button variant="secondary" onClick={() => { setParsed(null); setResult(null); }}>
            Import another file
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-8 space-y-10">
      <section>
        <Step n={1} title="Choose a file" />
        <label
          className={cn(
            "mt-3 flex cursor-pointer flex-col items-center justify-center gap-1 border border-dashed border-faint bg-fill px-6 py-10 text-center text-sm hover:bg-fill-2",
            parsed && "py-5",
          )}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) onFile(f);
          }}
        >
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          {parsed ? (
            <span>
              <span className="font-mono">{parsed.file}</span> · {parsed.rows.length.toLocaleString()} rows · choose another
            </span>
          ) : (
            <>
              <span className="font-medium">Drop a CSV here, or click to choose</span>
              <span className="text-[13px] text-muted">Up to {MAX_ROWS.toLocaleString()} rows</span>
            </>
          )}
        </label>
      </section>

      {parsed && (
        <>
          <section>
            <Step n={2} title="Match columns" />
            {!hasIdentity && (
              <p className="mt-2 border-l-2 border-ink pl-3 text-[13px]">Map at least one column to Email or LinkedIn URL.</p>
            )}
            <table className="mt-3 w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="py-2 font-normal">Column in file</th>
                  <th className="py-2 font-normal">Example</th>
                  <th className="w-[220px] py-2 font-normal">Import as</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {parsed.headers.map((h) => {
                  const used = new Set(Object.entries(mapping).filter(([k]) => k !== h).map(([, v]) => v));
                  return (
                    <tr key={h}>
                      <td className="py-1.5 font-medium">{h}</td>
                      <td className="max-w-[320px] truncate py-1.5 font-mono text-[12px] text-muted">
                        {parsed.rows.find((r) => r[h])?.[h] ?? "—"}
                      </td>
                      <td className="py-1.5">
                        <Select
                          aria-label={`Import ${h} as`}
                          className="h-8 text-[13px]"
                          value={mapping[h]}
                          onChange={(e) => setMapping({ ...mapping, [h]: e.target.value as Mapping[string] })}
                        >
                          {LEAD_FIELDS.map((f) => (
                            <option key={f} value={f} disabled={used.has(f)}>
                              {FIELD_LABEL[f]}
                            </option>
                          ))}
                          <option value="property">Custom property</option>
                          <option value="ignore">Don&apos;t import</option>
                        </Select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section>
            <Step n={3} title="Preview" />
            <div className="mt-3 flex gap-2 font-mono text-[12px]">
              <Badge tone="solid">{leads.valid.length.toLocaleString()} ready</Badge>
              {leads.invalid > 0 && <Badge tone="outline">{leads.invalid.toLocaleString()} without email or LinkedIn</Badge>}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left text-muted">
                    {["Name", "Title", "Company", "Email", "LinkedIn"].map((h) => (
                      <th key={h} className="py-2 font-normal">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {leads.valid.slice(0, 5).map((l, i) => (
                    <tr key={i}>
                      <td className="py-1.5">{l.full_name ?? "—"}</td>
                      <td className="py-1.5 text-muted">{l.title ?? "—"}</td>
                      <td className="py-1.5">
                        {l.company_name ?? "—"} <span className="font-mono text-[11px] text-muted">{l.company_domain}</span>
                      </td>
                      <td className="py-1.5 font-mono text-[12px]">{l.email ?? "—"}</td>
                      <td className="py-1.5 font-mono text-[12px]">{l.linkedin_url?.replace("https://www.linkedin.com/in/", "in/") ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <Step n={4} title="Add to a list" />
            <div className="mt-3 flex max-w-[640px] flex-wrap items-end gap-3">
              <div className="w-[240px]">
                <Label htmlFor="list">List</Label>
                <Select id="list" value={listChoice} onChange={(e) => setListChoice(e.target.value)}>
                  <option value="new">New list…</option>
                  {lists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              </div>
              {listChoice === "new" && (
                <div className="min-w-[240px] flex-1">
                  <Label htmlFor="name">New list name</Label>
                  <Input id="name" value={newName} maxLength={80} onChange={(e) => setNewName(e.target.value)} />
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center gap-4">
              <Button size="lg" disabled={!hasIdentity || !leads.valid.length || !!progress} onClick={run}>
                {progress ? `Importing ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}` : `Import ${leads.valid.length.toLocaleString()} leads`}
              </Button>
              {progress && (
                <div className="flex w-[240px] gap-[2px]" aria-hidden>
                  {Array.from({ length: 20 }, (_, i) => (
                    <span key={i} className={cn("h-2 flex-1", i < Math.round((progress.done / progress.total) * 20) ? "bg-ink" : "bg-fill")} />
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {error && (
        <p role="alert" className="border-l-2 border-ink pl-3 text-[13px]">
          {error}
        </p>
      )}
    </div>
  );
}

function Step({ n, title }: { n: number; title: string }) {
  return (
    <h2 className="flex items-baseline gap-3">
      <span className="font-mono text-[12px] text-muted">{String(n).padStart(2, "0")}</span>
      <span className="display text-[22px]">{title}</span>
    </h2>
  );
}
