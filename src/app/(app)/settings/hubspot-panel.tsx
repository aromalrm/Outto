"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { LEAD_STATUSES, LEAD_STATUS_LABEL, type HubspotSettings } from "@/lib/crm/hubspot-settings";
import type { HubspotPanel as Panel } from "@/lib/services/hubspot";
import { retryHubspotFailures, saveHubspotSettings } from "@/lib/services/hubspot-actions";

export function HubspotPanel({ panel, admin }: { panel: Panel; admin: boolean }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(panel.enabled);
  const [s, setS] = useState<HubspotSettings>(panel.settings);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof HubspotSettings>(k: K, v: HubspotSettings[K]) => setS((p) => ({ ...p, [k]: v }));
  const locked = !admin || !panel.configured;

  const save = () =>
    start(async () => {
      setMsg(null);
      const r = await saveHubspotSettings({ enabled, settings: s });
      setMsg(r.ok ? "Saved." : r.error);
      if (r.ok) router.refresh();
    });

  return (
    <div className="py-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-medium">HubSpot activity sync</div>
          <div className="text-[13px] text-muted">
            Logs every send and reply on the HubSpot contact: LinkedIn as a note, email as an email. Updates the lead status on interested replies.
          </div>
          <div className="mt-1 font-mono text-[12px] text-muted">
            {panel.pending} waiting · {panel.synced7d} synced in 7 days · {panel.failed} failed
          </div>
          {panel.failed > 0 && panel.lastError && <div className="mt-1 text-[13px]">Last error: {panel.lastError}</div>}
          {!panel.configured && <div className="mt-1 text-[13px]">Set HUBSPOT_ACCESS_TOKEN to turn this on.</div>}
        </div>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="size-4 accent-ink" checked={enabled} disabled={locked} onChange={(e) => setEnabled(e.target.checked)} />
          Sync to HubSpot
        </label>
      </div>

      <fieldset disabled={locked} className="mt-4 grid grid-cols-1 gap-4 disabled:opacity-60 md:grid-cols-2">
        <div>
          <Label htmlFor="hs-status">Lead status on an interested reply</Label>
          <Select id="hs-status" value={s.interested_status} onChange={(e) => set("interested_status", e.target.value as HubspotSettings["interested_status"])}>
            <option value="">Don&apos;t change it</option>
            {LEAD_STATUSES.map((v) => (
              <option key={v} value={v}>
                {LEAD_STATUS_LABEL[v]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" className="size-4 accent-ink" checked={s.create_deal} onChange={(e) => set("create_deal", e.target.checked)} />
            Create a deal on the first interested reply
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" className="size-4 accent-ink" checked={s.contacts_without_email} onChange={(e) => set("contacts_without_email", e.target.checked)} />
            Log LinkedIn leads without an email (matched by name and company, created if new)
          </label>
        </div>
        {s.create_deal && (
          <>
            <div>
              <Label htmlFor="hs-pipeline">Deal pipeline ID</Label>
              <Input id="hs-pipeline" value={s.deal_pipeline} onChange={(e) => set("deal_pipeline", e.target.value)} placeholder="default" />
            </div>
            <div>
              <Label htmlFor="hs-stage">Deal stage ID</Label>
              <Input id="hs-stage" value={s.deal_stage} onChange={(e) => set("deal_stage", e.target.value)} placeholder="appointmentscheduled" />
            </div>
          </>
        )}
      </fieldset>

      {admin && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={save} disabled={pending || !panel.configured}>
            {pending ? "Saving…" : "Save"}
          </Button>
          {panel.failed > 0 && (
            <Button
              size="sm"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await retryHubspotFailures();
                  setMsg(r.ok ? `Queued ${r.count} again.` : r.error);
                  router.refresh();
                })
              }
            >
              Retry failed
            </Button>
          )}
          {msg && <span className="text-[13px] text-muted">{msg}</span>}
        </div>
      )}
      <p className="mt-3 text-[12px] text-muted">Only activity after you turn sync on is logged. Pipeline and stage IDs are under HubSpot → Settings → Objects → Deals → Pipelines.</p>
    </div>
  );
}
