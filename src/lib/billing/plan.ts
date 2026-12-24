/** How a Stripe subscription maps onto an organization. Pure, so it can be tested without Stripe. */

export type SubLike = {
  id: string;
  status: string;
  trial_end: number | null;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  items: { data: { quantity?: number | null; current_period_end?: number | null; price: { id: string; recurring?: { interval: string; interval_count: number } | null } }[] };
};

export type OrgPlan = {
  stripe_subscription_id: string;
  plan_status: string;
  plan_interval: string | null;
  plan_renews_at: string | null;
  trial_ends_at: string | null;
  cancel_at: string | null;
  linkedin_seats: number;
  billing_blocked: boolean;
};

/** Seats are usable while the plan runs; past_due keeps them while Stripe retries the card. */
const KEEPS_SEATS = new Set(["trialing", "active", "past_due"]);
/** The plan ended: stop sending until it restarts. `incomplete` is a first payment still in progress. */
const ENDED = new Set(["canceled", "unpaid", "incomplete_expired", "paused"]);

const iso = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null);

export function intervalLabel(r: { interval: string; interval_count: number } | null | undefined) {
  if (!r) return null;
  if (r.interval_count === 1) return r.interval;
  return `${r.interval_count} ${r.interval}s`;
}

export function planFromSubscription(sub: SubLike, priceIds: string[]): OrgPlan {
  const ours = sub.items.data.filter((i) => priceIds.includes(i.price.id));
  const items = ours.length ? ours : sub.items.data;
  const quantity = items.reduce((n, i) => n + (i.quantity ?? 0), 0);
  const end = Math.min(...items.map((i) => i.current_period_end ?? Infinity));
  const renews = Number.isFinite(end) ? end : null;
  return {
    stripe_subscription_id: sub.id,
    plan_status: sub.status,
    plan_interval: intervalLabel(items[0]?.price.recurring),
    plan_renews_at: iso(renews),
    trial_ends_at: sub.status === "trialing" ? iso(sub.trial_end) : null,
    cancel_at: iso(sub.cancel_at ?? (sub.cancel_at_period_end ? renews : null)),
    linkedin_seats: KEEPS_SEATS.has(sub.status) ? quantity : 0,
    billing_blocked: ENDED.has(sub.status),
  };
}

/** True when a subscription event should be ignored: an old subscription ending while a newer one runs. */
export function isStale(sub: SubLike, current: string | null) {
  return !!current && current !== sub.id && ENDED.has(sub.status);
}
