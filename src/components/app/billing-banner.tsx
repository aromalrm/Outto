import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { billingConfigured } from "@/lib/env";

/** One line across the app when a payment failed or the plan ended. Render inside Suspense. */
export async function BillingBanner() {
  if (!billingConfigured) return null;
  const { data } = await (await createClient()).from("organizations").select("plan_status, billing_blocked").maybeSingle();
  if (!data) return null;
  const text = data.billing_blocked
    ? "The plan has ended, so sending is paused."
    : data.plan_status === "past_due"
      ? "The last payment failed. Update the card so sending doesn't stop."
      : null;
  if (!text) return null;
  return (
    <div role="alert" className="mb-6 flex items-center justify-between bg-fill px-4 py-2.5 text-[13px]">
      <span>{text}</span>
      <Link href="/settings#billing" className="link">
        Billing
      </Link>
    </div>
  );
}
