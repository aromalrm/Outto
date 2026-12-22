"use client";

import { useActionState } from "react";
import { addSuppressions } from "@/lib/services/suppression-actions";
import { REASON_LABEL, SUPPRESSION_REASONS } from "@/lib/leads/suppression";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";

export function AddSuppressions() {
  const [state, action, pending] = useActionState(addSuppressions, undefined);
  return (
    <form action={action} className="mt-6 grid grid-cols-1 gap-4 bg-fill p-5 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div>
        <Label htmlFor="values">Emails, domains or LinkedIn profile URLs, one per line</Label>
        <textarea
          id="values"
          name="values"
          rows={5}
          required
          placeholder={"jane@customer.com\ncompetitor.io\nlinkedin.com/in/someone"}
          className="w-full resize-y bg-paper p-3 font-mono text-[12px] outline-none placeholder:text-faint focus:bg-fill-2"
        />
      </div>
      <div className="flex flex-col gap-3">
        <div>
          <Label htmlFor="reason">Reason</Label>
          <Select id="reason" name="reason" defaultValue="existing_customer" className="bg-paper">
            {SUPPRESSION_REASONS.map((r) => (
              <option key={r} value={r}>
                {REASON_LABEL[r]}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="expires_days">Expires</Label>
            <Select id="expires_days" name="expires_days" defaultValue="0" className="bg-paper">
              <option value="0">Never</option>
              <option value="30">In 30 days</option>
              <option value="90">In 90 days</option>
              <option value="365">In a year</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="note">Note</Label>
            <Input id="note" name="note" maxLength={300} placeholder="optional" className="bg-paper" />
          </div>
        </div>
        <div className="mt-auto flex items-center gap-3">
          <Button disabled={pending}>{pending ? "Adding…" : "Add suppressions"}</Button>
          {state?.ok && <span className="text-[13px]">{state.ok}</span>}
          {state?.error && (
            <span role="alert" className="text-[13px]">
              {state.error}
            </span>
          )}
        </div>
        {state?.invalid && (
          <p className="font-mono text-[11px] text-muted">Not recognised: {state.invalid.slice(0, 5).join(", ")}{state.invalid.length > 5 ? "…" : ""}</p>
        )}
      </div>
    </form>
  );
}
