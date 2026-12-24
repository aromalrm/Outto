"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { registerInboxWebhooks } from "@/lib/services/inbox-setup-actions";

export function InboxWebhooks() {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
      <div>
        <div className="font-medium">Inbox webhooks</div>
        <div className="text-[13px] text-muted">Sends new LinkedIn messages and emails to Outto as they arrive. Without them the inbox still syncs every 15 minutes.</div>
        {msg && <div className="mt-1 text-[13px]">{msg}</div>}
      </div>
      <Button
        size="sm"
        variant="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await registerInboxWebhooks();
            if (!r.ok) setMsg(r.error);
            else setMsg(r.created.length ? `Connected: ${r.created.join(", ")}.` : "Already connected.");
          })
        }
      >
        {pending ? "Connecting…" : "Connect"}
      </Button>
    </div>
  );
}
