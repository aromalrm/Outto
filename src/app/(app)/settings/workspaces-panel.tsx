"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { archiveWorkspace, createWorkspace, renameOrganization, renameWorkspace, setMemberWorkspaces } from "@/lib/services/workspace-actions";

type Ws = { id: string; name: string; archived_at: string | null };
type Member = { id: string; label: string; role: "admin" | "member"; workspaceIds: string[] };

export function WorkspacesPanel({ org, workspaces, current, members }: { org: string; workspaces: Ws[]; current: string; members: Member[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [orgName, setOrgName] = useState(org);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done?: () => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? null : (r.error ?? "Something went wrong."));
      if (r.ok) {
        done?.();
        router.refresh();
      }
    });

  const open = workspaces.filter((w) => !w.archived_at);

  return (
    <div>
      <p className="mt-1 text-sm text-muted">
        One workspace per client or team. Leads, campaigns, senders, inbox and settings are separate in each. Admins open every workspace; members open the ones
        ticked below.
      </p>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => renameOrganization({ name: orgName }));
        }}
      >
        <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} className="w-[280px]" aria-label="Organization name" />
        <Button variant="ghost" disabled={pending || orgName.trim() === org}>
          Rename organization
        </Button>
      </form>

      <table className="mt-4 w-full text-sm">
        <tbody className="divide-y divide-line">
          {workspaces.map((w) => (
            <tr key={w.id} className={w.archived_at ? "text-muted" : ""}>
              <td className="py-2.5">
                {editing?.id === w.id ? (
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(() => renameWorkspace(editing), () => setEditing(null));
                    }}
                  >
                    <Input autoFocus value={editing.name} onChange={(e) => setEditing({ id: w.id, name: e.target.value })} className="w-[240px]" aria-label="Workspace name" />
                    <Button disabled={pending}>Save</Button>
                    <button type="button" className="link text-[12px]" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <span>
                    {w.name} {w.id === current && <Badge tone="outline">Open</Badge>} {w.archived_at && <Badge tone="muted">Archived</Badge>}
                  </span>
                )}
              </td>
              <td className="py-2.5 text-right text-[12px]">
                {editing?.id !== w.id && (
                  <span className="space-x-3">
                    <button className="link" onClick={() => setEditing({ id: w.id, name: w.name })}>
                      Rename
                    </button>
                    {w.id !== current && (
                      <button className="link" disabled={pending} onClick={() => run(() => archiveWorkspace({ id: w.id, archived: !w.archived_at }))}>
                        {w.archived_at ? "Restore" : "Archive"}
                      </button>
                    )}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => createWorkspace({ name }), () => setName(""));
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Client or team name" className="w-[280px]" aria-label="New workspace name" />
        <Button disabled={pending || !name.trim()}>Add workspace</Button>
      </form>

      {members.some((m) => m.role === "member") && open.length > 0 && (
        <div className="mt-6">
          <h3 className="text-[13px] font-medium">Member access</h3>
          <table className="mt-2 w-full text-[13px]">
            <thead>
              <tr className="text-left text-muted">
                <th className="py-1.5 font-normal">Member</th>
                {open.map((w) => (
                  <th key={w.id} className="px-2 py-1.5 text-center font-normal">
                    {w.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {members
                .filter((m) => m.role === "member")
                .map((m) => (
                  <tr key={m.id}>
                    <td className="py-2">{m.label}</td>
                    {open.map((w) => {
                      const has = m.workspaceIds.includes(w.id);
                      return (
                        <td key={w.id} className="px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={has}
                            disabled={pending}
                            aria-label={`${m.label} can open ${w.name}`}
                            onChange={() =>
                              run(() =>
                                setMemberWorkspaces({ userId: m.id, workspaceIds: has ? m.workspaceIds.filter((x) => x !== w.id) : [...m.workspaceIds, w.id] }),
                              )
                            }
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
      {msg && <p className="mt-2 text-[13px]">{msg}</p>}
    </div>
  );
}
