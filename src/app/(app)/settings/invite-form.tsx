"use client";

import { useActionState, useState } from "react";
import { inviteMember } from "@/lib/services/actions";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

export function InviteForm({ workspaces, current }: { workspaces: { id: string; name: string }[]; current: string }) {
  const [state, action, pending] = useActionState(inviteMember, undefined);
  const [role, setRole] = useState("member");
  return (
    <form action={action} className="mt-4 flex flex-wrap gap-2">
      <Input name="email" type="email" required placeholder="teammate@company.com" className="w-[280px]" aria-label="Email to invite" />
      <Select name="role" className="w-[120px]" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
        <option value="member">Member</option>
        <option value="admin">Admin</option>
      </Select>
      <Button disabled={pending}>{pending ? "Inviting…" : "Invite"}</Button>
      {role === "member" && workspaces.length > 1 && (
        <fieldset className="flex w-full flex-wrap gap-x-4 gap-y-1 text-[13px]">
          <legend className="mb-1 text-muted">Can open</legend>
          {workspaces.map((w) => (
            <label key={w.id} className="flex items-center gap-1.5">
              <input type="checkbox" name="workspace" value={w.id} defaultChecked={w.id === current} />
              {w.name}
            </label>
          ))}
        </fieldset>
      )}
      {state && "error" in state && <p className="w-full text-[13px]">{state.error}</p>}
      {state && "ok" in state && <p className="w-full text-[13px] text-muted">{state.ok}</p>}
    </form>
  );
}
