"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { changeSeats, openBillingPortal, startCheckout } from "@/lib/services/billing-actions";
import type { PriceInfo } from "@/lib/billing/stripe";

export type Plan = {
  status: string;
  seats: number | null;
  used: number;
  interval: string | null;
  renewsAt: string | null;
  trialEndsAt: string | null;
  cancelAt: string | null;
  hasCustomer: boolean;
};

const LABEL: Record<string, string> = {
  none: "No plan",
  trialing: "Trial",
  active: "Active",
  past_due: "Payment failed",
  incomplete: "Waiting for payment",
  incomplete_expired: "Not started",
  unpaid: "Unpaid",
  canceled: "Ended",
  paused: "Paused",
};
const RUNNING = ["trialing", "active", "past_due"];
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");

function money(amount: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format(amount);
}

export function BillingPanel({ plan, prices, trialDays, hasAnnual }: { plan: Plan; prices: PriceInfo[]; trialDays: number; hasAnnual: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [seats, setSeats] = useState(String(Math.max(plan.seats ?? 0, plan.used, 1)));
  const [interval, setInterval] = useState<"monthly" | "annual">("monthly");
  const running = RUNNING.includes(plan.status);
  const n = Number(seats);
  const valid = Number.isInteger(n) && n >= 1 && n <= 1000;

  const go = (fn: () => Promise<{ ok: boolean; error?: string; url?: string }>) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return setMsg(r.error ?? "Something went wrong.");
      setMsg(null);
      if (r.url) window.location.assign(r.url);
      else router.refresh();
    });

  return (
    <div>
      <p className="mt-1 text-sm text-muted">Billed per connected LinkedIn account. Mailboxes are free. Every workspace shares the organization&apos;s seats.</p>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="flex items-center gap-2">
          Plan <Badge tone={plan.status === "active" || plan.status === "trialing" ? "solid" : "outline"}>{LABEL[plan.status] ?? plan.status}</Badge>
        </span>
        <span className="font-mono text-[12px] text-muted">
          LinkedIn seats {plan.used} used{plan.seats != null && running ? ` of ${plan.seats}` : ""}
        </span>
        {plan.status === "trialing" && <span className="text-[13px] text-muted">Trial ends {day(plan.trialEndsAt)}</span>}
        {running && plan.status !== "trialing" && plan.interval && (
          <span className="text-[13px] text-muted">
            Billed every {plan.interval} · next {day(plan.renewsAt)}
          </span>
        )}
        {plan.cancelAt && <span className="text-[13px]">Ends {day(plan.cancelAt)}</span>}
      </div>

      {plan.status === "past_due" && (
        <p role="alert" className="mt-3 border-l-2 border-ink pl-3 text-[13px]">
          The last payment failed. Stripe is retrying; update the card so sending doesn&apos;t stop.
        </p>
      )}
      {!running && plan.status !== "none" && plan.status !== "incomplete" && (
        <p role="alert" className="mt-3 border-l-2 border-ink pl-3 text-[13px]">
          The plan has ended, so every sender is paused. Start a plan to resume them.
        </p>
      )}

      {prices.length > 0 && (
        <table className="mt-4 text-[13px]">
          <tbody>
            {prices.map((p) => (
              <tr key={p.id} className="align-top">
                <td className="py-1 pr-6 text-muted">Every {p.interval}</td>
                <td className="py-1">
                  {p.tiers.length
                    ? p.tiers.map((t, i) => {
                        const from = i === 0 ? 1 : (p.tiers[i - 1].upTo ?? 0) + 1;
                        return (
                          <div key={i}>
                            {t.upTo ? `${from}–${t.upTo}` : `${from}+`} accounts: {money(t.amount, p.currency)} each
                          </div>
                        );
                      })
                    : p.flat != null && <div>{money(p.flat, p.currency)} per account</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form
        className="mt-4 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return setMsg("Seats must be between 1 and 1000.");
          go(() => (running ? changeSeats({ seats: n }) : startCheckout({ seats: n, interval })));
        }}
      >
        <Input value={seats} onChange={(e) => setSeats(e.target.value)} inputMode="numeric" className="w-[90px]" aria-label="LinkedIn seats" />
        <span className="text-[13px] text-muted">LinkedIn accounts</span>
        {!running && hasAnnual && (
          <Select value={interval} onChange={(e) => setInterval(e.target.value as "monthly" | "annual")} className="w-[130px]" aria-label="Billing period">
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
          </Select>
        )}
        <Button disabled={pending || !valid || (running && n === plan.seats)}>
          {running ? "Change seats" : plan.status === "none" && trialDays > 0 ? `Start ${trialDays}-day trial` : "Start plan"}
        </Button>
        {plan.hasCustomer && (
          <Button type="button" variant="secondary" disabled={pending} onClick={() => go(openBillingPortal)}>
            Card, invoices and cancelling
          </Button>
        )}
      </form>
      {running && <p className="mt-1 text-[12px] text-faint">Changes are prorated on the next invoice.</p>}
      {msg && <p className="mt-2 text-[13px]">{msg}</p>}
    </div>
  );
}
