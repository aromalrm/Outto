"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { disconnectApp } from "@/lib/oauth/apps-actions";
import type { ConnectedApp } from "@/lib/services/api-keys";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export function ConnectedApps({ apps, mcpUrl }: { apps: ConnectedApp[]; mcpUrl: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="mt-6">
      <h3 className="text-sm font-medium">Connected apps</h3>
      <p className="mt-0.5 text-[13px] text-muted">
        Claude, ChatGPT and other MCP clients connect without a key: add <span className="font-mono text-[12px]">{mcpUrl}</span> as a connector and
        sign in. Each connection works in the workspace picked when it was allowed.
      </p>
      {apps.length === 0 ? (
        <p className="mt-2 text-[13px] text-faint">None yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {apps.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div>
                <span className="font-medium">{a.client_name ?? "Unnamed app"}</span>
                <span className="text-[13px] text-muted">
                  {" "}
                  · {a.workspace_name} · connected {day(a.created_at)}
                  {a.last_used_at && ` · used ${day(a.last_used_at)}`}
                </span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    await disconnectApp(a.id);
                    router.refresh();
                  })
                }
              >
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
