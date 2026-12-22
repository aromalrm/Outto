"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createApiKey, revokeApiKey } from "@/lib/services/api-key-actions";
import type { ApiKeyRow } from "@/lib/services/api-keys";

const day = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : "never");

export function ApiKeys({ keys, base }: { keys: ApiKeyRow[]; base: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div>
      <p className="mt-1 text-sm text-muted">
        For agents and scripts. A key acts as you: it can read everything and do what you can, except approve or send messages, which stays with people in
        Outto. REST: <span className="font-mono text-[12px]">{base}/api/v1</span> · MCP: <span className="font-mono text-[12px]">{base}/api/mcp</span>
      </p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await createApiKey({ name });
            if (!r.ok) return setMsg(r.error);
            setFresh(r.key);
            setName("");
            setMsg(null);
            router.refresh();
          });
        }}
      >
        <Input aria-label="Key name" placeholder="Key name, e.g. Claude Code" value={name} onChange={(e) => setName(e.target.value)} className="max-w-[320px]" />
        <Button size="sm" disabled={pending || !name.trim()}>
          {pending ? "Creating…" : "Create key"}
        </Button>
      </form>
      {msg && (
        <p role="alert" className="mt-2 text-[13px]">
          {msg}
        </p>
      )}
      {fresh && (
        <div className="mt-3 bg-fill p-3 text-[13px]">
          <div className="font-medium">Copy this key now. It won&apos;t be shown again.</div>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 break-all bg-paper px-2 py-1.5 font-mono text-[12px]">{fresh}</code>
            <Button size="sm" variant="secondary" type="button" onClick={() => navigator.clipboard?.writeText(fresh)}>
              Copy
            </Button>
            <Button size="sm" variant="secondary" type="button" onClick={() => setFresh(null)}>
              Done
            </Button>
          </div>
        </div>
      )}
      {keys.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <tbody className="divide-y divide-line">
            {keys.map((k) => (
              <tr key={k.id}>
                <td className="py-2.5">
                  {k.name}
                  {!k.mine && <span className="ml-2 text-[12px] text-muted">{k.owner}</span>}
                </td>
                <td className="py-2.5 font-mono text-[12px] text-muted">{k.prefix}…</td>
                <td className="py-2.5 text-[12px] text-muted">Last used {day(k.last_used_at)}</td>
                <td className="py-2.5 text-right">
                  <button
                    className="link text-[12px]"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        if (!confirm(`Revoke "${k.name}"? Anything using it stops working.`)) return;
                        const r = await revokeApiKey({ id: k.id });
                        setMsg(r.ok ? null : r.error);
                        router.refresh();
                      })
                    }
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
