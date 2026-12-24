"use client";

import Link from "next/link";
import { useState } from "react";
import { stopEnrollments } from "@/lib/services/enroll-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Row = {
  id: string;
  status: string;
  lead: { id: string; name: string; sub: string } | null;
  owner: string;
  step: string;
  next: string | null;
  reason: string | null;
};

const REASON: Record<string, string> = {
  stopped_by_user: "Stopped by a teammate",
  campaign_archived: "Campaign archived",
  replied: "Replied",
  manual_message: "Messaged outside Outto",
  booked: "Booked a meeting",
  suppressed: "Suppressed",
  draft_discarded: "Draft discarded",
  finished: "Finished",
  lead_deleted: "Lead deleted",
  no_sender: "No sender available",
  send_interrupted: "Send interrupted",
};

export function EnrollmentTable({ campaignId, rows }: { campaignId: string; rows: Row[] }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const live = rows.filter((r) => r.status === "active" || r.status === "waiting");
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <div className="mt-3">
      <form
        action={async (f) => {
          await stopEnrollments(f);
          setSel(new Set());
        }}
        className="flex h-10 items-center gap-3 border-b border-line text-[13px]"
      >
        <input type="hidden" name="campaign_id" value={campaignId} />
        {[...sel].map((id) => (
          <input key={id} type="hidden" name="enrollment_id" value={id} />
        ))}
        {sel.size ? (
          <>
            <span className="font-mono">{sel.size} selected</span>
            <Button size="sm" variant="secondary">
              Stop for these people
            </Button>
          </>
        ) : (
          <span className="text-muted">Select people in progress to stop their sequence.</span>
        )}
      </form>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-muted">
            <th className="w-8 py-2 font-normal">
              <input
                type="checkbox"
                aria-label="Select all in progress"
                className="accent-ink"
                checked={live.length > 0 && live.every((r) => sel.has(r.id))}
                onChange={(e) => setSel(e.target.checked ? new Set(live.map((r) => r.id)) : new Set())}
              />
            </th>
            <th className="py-2 font-normal">Lead</th>
            <th className="py-2 font-normal">Teammate</th>
            <th className="py-2 font-normal">Step</th>
            <th className="py-2 font-normal">Status</th>
            <th className="py-2 text-right font-normal">Next</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => {
            const isLive = r.status === "active" || r.status === "waiting";
            return (
              <tr key={r.id}>
                <td className="py-2">
                  {isLive && <input type="checkbox" aria-label={`Select ${r.lead?.name}`} className="accent-ink" checked={sel.has(r.id)} onChange={() => toggle(r.id)} />}
                </td>
                <td className="py-2">
                  {r.lead ? (
                    <Link href={`/leads/${r.lead.id}`} className="font-medium hover:underline">
                      {r.lead.name}
                    </Link>
                  ) : (
                    "Deleted lead"
                  )}
                  {r.lead?.sub && <div className="text-muted">{r.lead.sub}</div>}
                </td>
                <td className="py-2 text-muted">{r.owner}</td>
                <td className="py-2">{r.step}</td>
                <td className="py-2">
                  <Badge tone={isLive ? "solid" : "muted"}>{r.status === "waiting" ? "waiting" : r.status}</Badge>
                  {r.reason && <div className="mt-0.5 text-[12px] text-muted">{REASON[r.reason] ?? r.reason.replace(/_/g, " ")}</div>}
                </td>
                <td className="py-2 text-right font-mono text-[12px] text-muted">
                  {isLive ? (r.next ? new Date(r.next).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : r.status === "waiting" ? "awaiting approval" : "at launch") : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
