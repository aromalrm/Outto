"use client";

import { useActionState } from "react";
import { saveBrief } from "@/lib/services/campaign-actions";
import { BRIEF_FIELDS, type Brief } from "@/lib/campaigns/brief";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function BriefForm({ id, name, brief }: { id: string; name: string; brief: Brief }) {
  const [state, action, pending] = useActionState(saveBrief, undefined);
  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      <div>
        <Label htmlFor="name">Campaign name</Label>
        <Input id="name" name="name" defaultValue={name} maxLength={100} required />
      </div>
      {BRIEF_FIELDS.map((f) => (
        <div key={f.key}>
          <Label htmlFor={f.key}>
            {f.label} <span className="text-faint">· {f.hint}</span>
          </Label>
          <textarea
            id={f.key}
            name={f.key}
            rows={f.rows}
            defaultValue={brief[f.key] ?? ""}
            maxLength={2000}
            className="w-full resize-y bg-fill p-3 text-sm outline-none placeholder:text-faint focus:bg-fill-2"
          />
        </div>
      ))}
      <div className="flex items-center gap-3">
        <Button disabled={pending}>{pending ? "Saving…" : "Save brief"}</Button>
        {state?.ok && <span className="text-[13px]">{state.ok}</span>}
        {state?.error && <span role="alert" className="text-[13px]">{state.error}</span>}
      </div>
    </form>
  );
}
