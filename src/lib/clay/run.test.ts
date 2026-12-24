import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { handleClayCallback } from "./run";

const RUN = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function fakeDb(opts: { expired?: boolean } = {}) {
  const updates: Record<string, unknown>[] = [];
  const rpcs: string[] = [];
  const tables: Record<string, Record<string, unknown>> = {
    clay_runs: { id: RUN, token_hash: sha("good"), lead_ids: [LEAD], subroutine_name: "Emails", expires_at: new Date(Date.now() + (opts.expired ? -1 : 1) * 86_400_000).toISOString() },
    leads: { id: LEAD, full_name: "Ana", first_name: "Ana", last_name: null, title: null, email: null, linkedin_url: null, location: null, properties: {} },
  };
  const db = {
    from: (t: string) => ({
      select: () => ({ eq: (_c: string, v: string) => ({ maybeSingle: async () => ({ data: tables[t]?.id === v ? tables[t] : null }) }) }),
      update: (u: Record<string, unknown>) => ({ eq: async () => (updates.push(u), { error: null }) }),
      insert: async () => ({ error: null }),
    }),
    rpc: async (name: string) => (rpcs.push(name), { error: null }),
  };
  return { db: db as never, updates, rpcs };
}

describe("clay callback", () => {
  it("rejects a wrong token or an unknown run", async () => {
    expect((await handleClayCallback(fakeDb().db, RUN, "bad", { outto_lead_id: LEAD })).status).toBe(401);
    expect((await handleClayCallback(fakeDb().db, OTHER, "good", { outto_lead_id: LEAD })).status).toBe(401);
  });
  it("rejects an expired run", async () => {
    expect((await handleClayCallback(fakeDb({ expired: true }).db, RUN, "good", { outto_lead_id: LEAD })).status).toBe(410);
  });
  it("updates only leads that were in the run", async () => {
    const f = fakeDb();
    const r = await handleClayCallback(f.db, RUN, "good", [
      { outto_lead_id: LEAD, "Work Email": "ana@acme.io", Seniority: "C-level" },
      { outto_lead_id: OTHER, email: "x@y.io" },
    ]);
    expect(r).toEqual({ status: 200, body: { applied: 1, skipped: [OTHER] } });
    expect(f.updates).toEqual([{ email: "ana@acme.io", email_status: "unknown", properties: { seniority: "C-level" } }]);
    expect(f.rpcs).toEqual(["clay_count_result"]);
  });
  it("needs a JSON object", async () => {
    expect((await handleClayCallback(fakeDb().db, RUN, "good", "hi")).status).toBe(422);
  });
});
