import { beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";

const SECRET = "whsec_test_secret";
let POST: (r: Request) => Promise<Response>;

beforeAll(async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.STRIPE_PRICE_MONTHLY = "price_m";
  ({ POST } = await import("./route"));
});

const signed = (payload: string, secret = SECRET) =>
  new Request("http://x/api/webhooks/stripe", {
    method: "POST",
    body: payload,
    headers: { "stripe-signature": new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload, secret }) },
  });

describe("stripe webhook", () => {
  it("refuses unsigned and wrongly signed events", async () => {
    expect((await POST(new Request("http://x", { method: "POST", body: "{}" }))).status).toBe(400);
    expect((await POST(signed(JSON.stringify({ id: "evt_1", type: "invoice.paid", data: { object: {} } }), "whsec_other"))).status).toBe(400);
  });
  it("accepts and skips events it doesn't use", async () => {
    const r = await POST(signed(JSON.stringify({ id: "evt_2", object: "event", type: "invoice.paid", data: { object: {} } })));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, ignored: "invoice.paid" });
  });
});
