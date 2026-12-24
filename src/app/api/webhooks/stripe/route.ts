import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { billingConfigured, env } from "@/lib/env";
import { stripe, syncSubscription } from "@/lib/billing/stripe";

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.trial_will_end",
]);

/** Stripe → Outto. Every event re-reads the subscription, so retries and out-of-order delivery are harmless. */
export async function POST(request: Request) {
  if (!billingConfigured) return NextResponse.json({ error: "billing is not configured" }, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "unsigned" }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(await request.text(), signature, env.stripeWebhookSecret);
  } catch {
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }

  let subscription: string | null = null;
  if (event.type === "checkout.session.completed") {
    const s = event.data.object as Stripe.Checkout.Session;
    subscription = typeof s.subscription === "string" ? s.subscription : (s.subscription?.id ?? null);
  } else if (SUBSCRIPTION_EVENTS.has(event.type)) {
    subscription = (event.data.object as Stripe.Subscription).id;
  }
  if (!subscription) return NextResponse.json({ ok: true, ignored: event.type });

  try {
    return NextResponse.json({ ok: true, ...(await syncSubscription(subscription)) });
  } catch (err) {
    console.error("stripe sync failed", event.id, err);
    // Stripe retries on a 5xx
    return NextResponse.json({ error: "sync failed" }, { status: 500 });
  }
}
