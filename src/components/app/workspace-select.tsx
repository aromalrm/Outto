"use client";

import { useFormStatus } from "react-dom";

/** Submits its form as soon as another workspace is picked. */
export function WorkspaceSelect({ current, workspaces }: { current: string; workspaces: { id: string; name: string }[] }) {
  const { pending } = useFormStatus();
  return (
    <select
      name="workspace"
      defaultValue={current}
      disabled={pending}
      aria-label="Workspace"
      onChange={(e) => e.currentTarget.form?.requestSubmit()}
      className="h-8 w-full truncate bg-fill px-2 text-[13px] font-medium text-ink outline-none focus:bg-fill-2"
    >
      {workspaces.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
    </select>
  );
}
