"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { deleteClaySubroutine, saveClaySubroutine } from "@/lib/services/clay-actions";
import type { ClayRun, ClaySubroutine } from "@/lib/services/clay";

export function ClayPanel({ subroutines, runs, admin }: { subroutines: ClaySubroutine[]; runs: ClayRun[]; admin: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-medium">Clay subroutines</div>
          <div className="text-[13px] text-muted">
            A Clay table with a webhook source. Outto sends each lead with <span className="font-mono text-[12px]">outto_lead_id</span> and a{" "}
            <span className="font-mono text-[12px]">callback_url</span>. End the table with an HTTP API column that POSTs the row as JSON to{" "}
            <span className="font-mono text-[12px]">callback_url</span>. Results fill blank fields and the rest become lead properties.
          </div>
        </div>
        {admin && !open && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            Add subroutine
          </Button>
        )}
      </div>
      {open && (
        <form
          className="mt-3 grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            start(async () => {
              const r = await saveClaySubroutine({
                name: String(f.get("name") ?? ""),
                description: String(f.get("description") ?? ""),
                webhook_url: String(f.get("webhook_url") ?? ""),
                auth_token: String(f.get("auth_token") ?? ""),
              });
              if (!r.ok) return setMsg(r.error);
              setMsg(null);
              setOpen(false);
              router.refresh();
            });
          }}
        >
          <Input name="name" placeholder="Name, e.g. Find work email" aria-label="Name" required />
          <Input name="description" placeholder="What it adds (optional)" aria-label="Description" />
          <Input name="webhook_url" placeholder="Webhook URL (https://api.clay.com/…)" aria-label="Webhook URL" required />
          <Input name="auth_token" placeholder="Webhook auth token (optional)" aria-label="Auth token" type="password" autoComplete="off" />
          <div className="flex gap-2 sm:col-span-2">
            <Button size="sm" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button size="sm" variant="secondary" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {msg && (
        <p role="alert" className="mt-2 text-[13px]">
          {msg}
        </p>
      )}
      {subroutines.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {subroutines.map((s) => (
            <li key={s.id} className="flex items-center justify-between py-2">
              <span>
                {s.name}
                {s.description && <span className="ml-2 text-[13px] text-muted">{s.description}</span>}
              </span>
              {admin && (
                <button
                  className="link text-[12px]"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      if (!confirm(`Remove "${s.name}"?`)) return;
                      const r = await deleteClaySubroutine({ id: s.id });
                      setMsg(r.ok ? null : r.error);
                      router.refresh();
                    })
                  }
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {runs.length > 0 && (
        <div className="mt-3">
          <div className="text-[12px] text-muted">Recent runs</div>
          <table className="mt-1 w-full font-mono text-[12px]">
            <tbody className="divide-y divide-line">
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="py-1.5 font-sans text-[13px]">{r.subroutine_name}</td>
                  <td className="py-1.5 text-muted">{r.created_at.slice(0, 16).replace("T", " ")}</td>
                  <td className="py-1.5 text-right">
                    {r.sent}/{r.leads} sent · {r.received} back{r.failed ? ` · ${r.failed} failed` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
