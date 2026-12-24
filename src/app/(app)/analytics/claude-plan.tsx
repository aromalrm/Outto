"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { explainAnalytics, type AnalyticsPlan } from "@/lib/services/analytics-actions";

/** "Summarise with Claude": a short written plan from this period's numbers, on request. */
export function ClaudePlan({ days, campaignId, available }: { days: number; campaignId?: string; available: boolean }) {
  const [plan, setPlan] = useState<AnalyticsPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!available) return null;
  return (
    <div className="mt-4">
      {!plan && (
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await explainAnalytics({ days, campaignId });
              if (r.ok) setPlan(r.plan);
              else setError(r.error);
            })
          }
        >
          {pending ? "Claude is reading the numbers…" : "Summarise with Claude"}
        </Button>
      )}
      {error && <p className="mt-2 text-[13px] text-muted">{error}</p>}
      {plan && (
        <div className="bg-fill p-4 text-[13px]">
          <p>{plan.summary}</p>
          {plan.actions.length > 0 && (
            <ol className="mt-3 list-decimal space-y-2 pl-5">
              {plan.actions.map((a, i) => (
                <li key={i}>
                  <span className="font-medium">{a.title}</span> <span className="text-muted">{a.why}</span>
                </li>
              ))}
            </ol>
          )}
          <p className="mt-3 text-[12px] text-faint">Written by Claude from the numbers on this page.</p>
        </div>
      )}
    </div>
  );
}
