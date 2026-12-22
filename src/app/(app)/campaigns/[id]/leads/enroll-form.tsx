"use client";

import { useActionState } from "react";
import { enrollList } from "@/lib/services/enroll-actions";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";

export function EnrollForm({ campaignId, lists, draft }: { campaignId: string; lists: { id: string; name: string; count: number }[]; draft: boolean }) {
  const [state, action, pending] = useActionState(enrollList, undefined);
  const r = state?.result;
  return (
    <form action={action} className="bg-fill p-4">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <div className="flex flex-wrap items-center gap-2">
        <Select name="list_id" defaultValue="" required className="max-w-[320px] bg-paper" aria-label="List to enroll">
          <option value="" disabled>
            Add people from a list…
          </option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.count})
            </option>
          ))}
        </Select>
        <Button disabled={pending}>{pending ? "Adding…" : "Add to campaign"}</Button>
        <span className="text-[13px] text-muted">{draft ? "Nothing sends until you launch." : "New people start at the next sending slot."}</span>
      </div>
      {state?.error && (
        <p role="alert" className="mt-3 text-[13px]">
          {state.error}
        </p>
      )}
      {r && (
        <p className="mt-3 text-[13px]">
          Added <b>{r.enrolled}</b>
          {[
            [r.already, "already in this campaign"],
            [r.elsewhere, "in another live campaign"],
            [r.suppressed, "suppressed"],
            [r.unreachable, "not reachable on this sequence's channels"],
          ]
            .filter(([n]) => Number(n) > 0)
            .map(([n, t]) => `, skipped ${n} ${t}`)
            .join("")}
          .
          {!!r.hubspot && ` HubSpot flagged ${r.hubspot} as ${r.hubspot === 1 ? "a customer or in an open deal" : "customers or in open deals"}; they count as suppressed.`}
        </p>
      )}
    </form>
  );
}
