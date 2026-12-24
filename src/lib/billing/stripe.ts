import "server-only";
import Stripe from "stripe";
import { cacheLife } from "next/cache";
import { createAdminClient } from "@/lib/supabase/server";
import { billingConfigured, env } from "@/lib/env";
import { isStale, planFromSubscription, type SubLike } from "./plan";

let client: Stripe | null = null;
/** Created on first use, so builds without a key don't fail. */
export function stripe() {
  if (!client) client = new Stripe(env.stripeSecretKey);
  return client;
}

export const priceIds = () => [env.stripePriceMonthly, env.stripePriceAnnual].filter(Boolean);

const PLAN_ENDED = "Plan ended";

/**
 * Reads the subscription from Stripe and writes its state onto the organization: status, seats,
 * renewal, trial. When the plan ends the organization's senders pause; when it restarts they resume.
 * Safe to run any number of times and in any order, because it always reads Stripe's current state.
 */
export async function syncSubscription(subscriptionId: string) {
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const db = createAdminClient();

  type OrgRow = { id: string; stripe_subscription_id: string | null; stripe_customer_id: string | null; billing_blocked: boolean };
  let { data: org } = await db.from("organizations").select("id, stripe_subscription_id, stripe_customer_id, billing_blocked").eq("stripe_customer_id", customer).maybeSingle<OrgRow>();
  const byMeta = sub.metadata?.organization_id;
  if (!org && byMeta) {
    ({ data: org } = await db.from("organizations").select("id, stripe_subscription_id, stripe_customer_id, billing_blocked").eq("id", byMeta).maybeSingle<OrgRow>());
    if (org?.stripe_customer_id && org.stripe_customer_id !== customer) org = null;
  }
  if (!org) return { ignored: "no organization for this customer" };
  if (isStale(sub as unknown as SubLike, org.stripe_subscription_id)) return { ignored: "an older subscription" };

  const plan = planFromSubscription(sub as unknown as SubLike, priceIds());
  const { error } = await db.from("organizations").update({ ...plan, stripe_customer_id: customer }).eq("id", org.id);
  if (error) throw new Error(error.message);

  const { data: ws } = await db.from("workspaces").select("id").eq("organization_id", org.id);
  const wsIds = (ws ?? []).map((w) => w.id);
  if (plan.billing_blocked && !org.billing_blocked && wsIds.length) {
    await db.from("sender_accounts").update({ status: "paused", status_detail: PLAN_ENDED }).in("workspace_id", wsIds).in("status", ["ok", "connecting"]);
  }
  if (!plan.billing_blocked && org.billing_blocked && wsIds.length) {
    // Unipile's status webhooks correct any that turned unhealthy meanwhile
    await db.from("sender_accounts").update({ status: "ok", status_detail: null }).in("workspace_id", wsIds).eq("status", "paused").eq("status_detail", PLAN_ENDED);
  }
  return { organization: org.id, status: plan.plan_status, seats: plan.linkedin_seats };
}

export type PriceInfo = { id: string; interval: string | null; currency: string; tiers: { upTo: number | null; amount: number }[]; flat: number | null };

/** The prices shown on the billing panel, refreshed hourly. */
export async function listPrices(): Promise<PriceInfo[]> {
  "use cache";
  cacheLife("hours");
  if (!billingConfigured) return [];
  const out: PriceInfo[] = [];
  for (const id of priceIds()) {
    const p = await stripe().prices.retrieve(id, { expand: ["tiers"] }).catch(() => null);
    if (!p) continue;
    const r = p.recurring;
    out.push({
      id,
      interval: r ? (r.interval_count === 1 ? r.interval : `${r.interval_count} ${r.interval}s`) : null,
      currency: p.currency,
      tiers: (p.tiers ?? []).map((t) => ({ upTo: t.up_to, amount: (t.unit_amount ?? Number(t.unit_amount_decimal ?? 0)) / 100 })),
      flat: p.unit_amount != null ? p.unit_amount / 100 : null,
    });
  }
  return out;
}
