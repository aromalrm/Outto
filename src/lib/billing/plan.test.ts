import { describe, expect, it } from "vitest";
import { isStale, planFromSubscription, type SubLike } from "./plan";

const T = 1_800_000_000;
const sub = (over: Partial<SubLike> = {}): SubLike => ({
  id: "sub_1",
  status: "active",
  trial_end: null,
  cancel_at: null,
  cancel_at_period_end: false,
  items: { data: [{ quantity: 4, current_period_end: T, price: { id: "price_m", recurring: { interval: "week", interval_count: 4 } } }] },
  ...over,
});

describe("billing plan", () => {
  it("gives the subscription's quantity as seats while it runs", () => {
    const p = planFromSubscription(sub(), ["price_m"]);
    expect(p).toMatchObject({ plan_status: "active", linkedin_seats: 4, billing_blocked: false, plan_interval: "4 weeks" });
    expect(p.plan_renews_at).toBe(new Date(T * 1000).toISOString());
  });
  it("keeps seats in a trial and while a payment is retried", () => {
    expect(planFromSubscription(sub({ status: "trialing", trial_end: T }), ["price_m"])).toMatchObject({ linkedin_seats: 4, trial_ends_at: new Date(T * 1000).toISOString() });
    expect(planFromSubscription(sub({ status: "past_due" }), ["price_m"])).toMatchObject({ linkedin_seats: 4, billing_blocked: false });
  });
  it("blocks when the plan ends, not while the first payment is in progress", () => {
    expect(planFromSubscription(sub({ status: "canceled" }), ["price_m"])).toMatchObject({ linkedin_seats: 0, billing_blocked: true });
    expect(planFromSubscription(sub({ status: "unpaid" }), ["price_m"])).toMatchObject({ linkedin_seats: 0, billing_blocked: true });
    expect(planFromSubscription(sub({ status: "incomplete" }), ["price_m"])).toMatchObject({ linkedin_seats: 0, billing_blocked: false });
  });
  it("shows a scheduled cancellation", () => {
    expect(planFromSubscription(sub({ cancel_at_period_end: true }), ["price_m"]).cancel_at).toBe(new Date(T * 1000).toISOString());
  });
  it("counts only Outto's prices when the subscription has other items", () => {
    const s = sub();
    s.items.data.push({ quantity: 1, current_period_end: T, price: { id: "price_other", recurring: { interval: "month", interval_count: 1 } } });
    expect(planFromSubscription(s, ["price_m"]).linkedin_seats).toBe(4);
  });
  it("ignores an old subscription ending after a new one started", () => {
    expect(isStale(sub({ id: "sub_old", status: "canceled" }), "sub_new")).toBe(true);
    expect(isStale(sub({ id: "sub_new", status: "canceled" }), "sub_new")).toBe(false);
    expect(isStale(sub({ id: "sub_new", status: "active" }), "sub_old")).toBe(false);
  });
});
