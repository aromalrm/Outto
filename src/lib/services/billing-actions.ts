"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { currentActor } from "@/lib/agent/actor";
import { billingConfigured, env } from "@/lib/env";
import { priceIds, stripe, syncSubscription } from "@/lib/billing/stripe";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const RUNNING = ["trialing", "active", "past_due"];

async function base() {
  const h = await headers();
  return (h.get("origin") ?? env.appUrl).replace(/\/$/, "");
}

async function adminOrg() {
  const me = await requireUser();
  if (currentActor()) return { error: "Billing is managed in Outto, not over the API." } as const;
  if (me.role !== "admin" || !me.organization_id) return { error: "Only admins can manage billing." } as const;
  if (!billingConfigured || !env.supabaseServiceKey) return { error: "Billing isn't set up on this deployment yet." } as const;
  const { data: org } = await createAdminClient()
    .from("organizations")
    .select("id, name, stripe_customer_id, stripe_subscription_id, plan_status")
    .eq("id", me.organization_id)
    .single();
  if (!org) return { error: "Organization not found." } as const;
  return { me, org } as const;
}

async function seatsInUse() {
  const { data } = await (await createClient()).rpc("seat_usage");
  return (data as { used?: number } | null)?.used ?? 0;
}

function failure(err: unknown) {
  const msg = err instanceof Error ? err.message : "";
  return { ok: false as const, error: msg ? `Stripe: ${msg}` : "Stripe didn't answer. Try again." };
}

/** Starts a plan through Stripe Checkout. The first plan gets the trial. */
export async function startCheckout(input: { seats: number; interval: "monthly" | "annual" }): Promise<Result<{ url: string }>> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const v = z.object({ seats: z.number().int().min(1).max(1000), interval: z.enum(["monthly", "annual"]) }).safeParse(input);
  if (!v.success) return { ok: false, error: "Pick how many LinkedIn accounts." };
  if (RUNNING.includes(a.org.plan_status)) return { ok: false, error: "There's already a plan. Change its seats instead." };
  const price = v.data.interval === "annual" && env.stripePriceAnnual ? env.stripePriceAnnual : env.stripePriceMonthly;
  const used = await seatsInUse();
  const seats = Math.max(v.data.seats, used, 1);
  try {
    let customer = a.org.stripe_customer_id;
    if (!customer) {
      const c = await stripe().customers.create({ name: a.org.name, email: a.me.email, metadata: { organization_id: a.org.id } });
      customer = c.id;
      await createAdminClient().from("organizations").update({ stripe_customer_id: customer }).eq("id", a.org.id);
    }
    const trial = !a.org.stripe_subscription_id && env.stripeTrialDays > 0 ? env.stripeTrialDays : undefined;
    const root = await base();
    const session = await stripe().checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: a.org.id,
      line_items: [{ price, quantity: seats, adjustable_quantity: { enabled: true, minimum: Math.max(used, 1), maximum: 1000 } }],
      subscription_data: { metadata: { organization_id: a.org.id }, ...(trial ? { trial_period_days: trial } : {}) },
      payment_method_collection: "always",
      allow_promotion_codes: true,
      success_url: `${root}/settings?billing=started#billing`,
      cancel_url: `${root}/settings#billing`,
    });
    if (!session.url) return { ok: false, error: "Stripe didn't return a checkout page." };
    return { ok: true, url: session.url };
  } catch (err) {
    return failure(err);
  }
}

/** Adds or removes seats on the running plan. Stripe prorates the difference on the next invoice. */
export async function changeSeats(input: { seats: number }): Promise<Result> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const seats = z.number().int().min(1).max(1000).safeParse(input.seats);
  if (!seats.success) return { ok: false, error: "Seats must be between 1 and 1000." };
  if (!a.org.stripe_subscription_id || !RUNNING.includes(a.org.plan_status)) return { ok: false, error: "Start a plan first." };
  const used = await seatsInUse();
  if (seats.data < used) return { ok: false, error: `${used} LinkedIn accounts are connected. Remove some under Senders before going below ${used}.` };
  try {
    const sub = await stripe().subscriptions.retrieve(a.org.stripe_subscription_id);
    const item = sub.items.data.find((i) => priceIds().includes(i.price.id)) ?? sub.items.data[0];
    if (!item) return { ok: false, error: "The plan has no seat item." };
    await stripe().subscriptions.update(sub.id, { items: [{ id: item.id, quantity: seats.data }], proration_behavior: "create_prorations" });
    await syncSubscription(sub.id);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/settings");
  revalidatePath("/senders");
  return { ok: true };
}

/** Stripe's billing portal: card, invoices, cancelling. */
export async function openBillingPortal(): Promise<Result<{ url: string }>> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  if (!a.org.stripe_customer_id) return { ok: false, error: "Start a plan first." };
  try {
    const s = await stripe().billingPortal.sessions.create({ customer: a.org.stripe_customer_id, return_url: `${await base()}/settings#billing` });
    return { ok: true, url: s.url };
  } catch (err) {
    return failure(err);
  }
}
