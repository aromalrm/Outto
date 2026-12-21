"use client";

import { useActionState } from "react";
import { inviteMember } from "@/lib/services/actions";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

export function InviteForm() {
  const [state, action, pending] = useActionState(inviteMember, undefined);
  return (
    <form action={action} className="mt-4 flex flex-wrap gap-2">
      <Input name="email" type="email" required placeholder="teammate@company.com" className="w-[280px]" aria-label="Email to invite" />
      <Select name="role" className="w-[120px]" aria-label="Role" defaultValue="member">
        <option value="member">Member</option>
        <option value="admin">Admin</option>
      </Select>
      <Button disabled={pending}>{pending ? "Inviting…" : "Invite"}</Button>
      {state && "error" in state && <p className="w-full text-[13px]">{state.error}</p>}
      {state && "ok" in state && <p className="w-full text-[13px] text-muted">{state.ok}</p>}
    </form>
  );
}
