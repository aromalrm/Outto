"use client";

import { useActionState } from "react";
import { launchCampaign, pauseCampaign } from "@/lib/services/enroll-actions";
import { Button } from "@/components/ui/button";

export function CampaignControls({ id, status }: { id: string; status: string }) {
  const [launchState, launch, launching] = useActionState(launchCampaign, undefined);
  const [pauseState, pause, pausing] = useActionState(pauseCampaign, undefined);
  const state = launchState ?? pauseState;
  if (status === "archived") return null;
  return (
    <div className="flex flex-col items-end gap-2">
      {status === "active" ? (
        <form action={pause}>
          <input type="hidden" name="id" value={id} />
          <Button variant="secondary" disabled={pausing}>
            {pausing ? "Pausing…" : "Pause campaign"}
          </Button>
        </form>
      ) : (
        <form action={launch}>
          <input type="hidden" name="id" value={id} />
          <Button disabled={launching}>{launching ? "Checking…" : status === "paused" ? "Resume campaign" : "Launch campaign"}</Button>
        </form>
      )}
      {state?.error && (
        <div role="alert" className="max-w-[420px] text-right text-[13px]">
          {state.error}
          {state.issues && (
            <ul className="mt-1 text-muted">
              {state.issues.slice(0, 5).map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
