"use client";

import { useActionState } from "react";
import { saveSenders } from "@/lib/services/campaign-actions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type Sender = { id: string; channel: "linkedin" | "email"; provider: string | null; name: string; handle: string | null; status: string; owner: string; owner_user_id: string };

const PROVIDER: Record<string, string> = {
  linkedin_classic: "LinkedIn",
  linkedin_sales_nav: "Sales Navigator",
  linkedin_recruiter: "Recruiter",
  gmail: "Gmail",
  outlook: "Outlook",
  imap: "Email",
};

export function SendersForm({ id, senders, selected }: { id: string; senders: Sender[]; selected: string[] }) {
  const [state, action, pending] = useActionState(saveSenders, undefined);
  const owners = [...new Map(senders.map((s) => [s.owner_user_id, s.owner])).entries()];
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <div className="space-y-6">
        {owners.map(([uid, owner]) => (
          <section key={uid}>
            <h3 className="font-mono text-[11px] uppercase text-muted">{owner}</h3>
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {senders
                .filter((s) => s.owner_user_id === uid)
                .map((s) => (
                  <li key={s.id}>
                    <label className="flex cursor-pointer items-center gap-3 py-2.5 text-sm">
                      <input type="checkbox" name="sender_id" value={s.id} defaultChecked={selected.includes(s.id)} className="accent-ink" />
                      <span className="font-medium">{s.name}</span>
                      <span className="font-mono text-[12px] text-muted">{s.handle}</span>
                      <span className="ml-auto flex gap-2">
                        <Badge tone="muted">{PROVIDER[s.provider ?? ""] ?? s.channel}</Badge>
                        {s.status !== "ok" && <Badge tone="outline">{s.status.replace("_", " ")}</Badge>}
                      </span>
                    </label>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="mt-6 flex items-center gap-3">
        <Button disabled={pending}>{pending ? "Saving…" : "Save senders"}</Button>
        {state?.ok && <span className="text-[13px]">{state.ok}</span>}
        {state?.error && <span role="alert" className="text-[13px]">{state.error}</span>}
      </div>
    </form>
  );
}
