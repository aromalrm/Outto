import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/server";
import { nextAttempt, PAUSE_AFTER_FAILURES } from "./events";
import { signedHeaders } from "./sign";
import { postJson } from "./post";

type Db = SupabaseClient;
type Delivery = { id: string; endpoint_id: string; workspace_id: string; event_id: number | null; event_type: string; payload: Record<string, unknown> | null; attempts: number; created_at: string };
type Endpoint = { id: string; url: string; secret: string; status: string; failures: number };

const LEAD_COLS = "id, full_name, first_name, last_name, title, email, linkedin_url, location, source, properties, company:companies(name, domain, linkedin_url)";

/** What a receiver gets: the event plus the lead, campaign and sender it's about, as they were when first sent. */
export async function buildPayload(db: Db, d: Pick<Delivery, "id" | "event_id" | "event_type" | "workspace_id" | "created_at">) {
  const { data: ev } = d.event_id
    ? await db.from("events").select("type, lead_id, campaign_id, sender_id, payload, created_at").eq("id", d.event_id).maybeSingle()
    : { data: null };
  const [lead, campaign, sender] = await Promise.all([
    ev?.lead_id ? db.from("leads").select(LEAD_COLS).eq("id", ev.lead_id).maybeSingle().then((r) => r.data) : null,
    ev?.campaign_id ? db.from("campaigns").select("id, name").eq("id", ev.campaign_id).maybeSingle().then((r) => r.data) : null,
    ev?.sender_id ? db.from("sender_accounts").select("id, channel, display_name, handle").eq("id", ev.sender_id).maybeSingle().then((r) => r.data) : null,
  ]);
  const details = { ...((ev?.payload as Record<string, unknown>) ?? {}) };
  // internal bookkeeping receivers don't need
  delete details.task_id;
  delete details.step_index;
  return {
    id: d.id,
    type: d.event_type,
    created_at: ev?.created_at ?? d.created_at,
    workspace_id: d.workspace_id,
    data: { lead, campaign, sender, details },
  };
}

async function attempt(db: Db, d: Delivery, ep: Endpoint) {
  let payload = d.payload;
  if (!payload) {
    payload = await buildPayload(db, d);
    await db.from("webhook_deliveries").update({ payload }).eq("id", d.id);
  }
  const body = JSON.stringify(payload);
  const r = await postJson(ep.url, { ...signedHeaders(ep.secret, d.id, body), "x-outto-event": d.event_type }, body);
  const ok = r.status != null && r.status >= 200 && r.status < 300;
  const attempts = d.attempts + 1;
  const now = new Date();
  if (ok) {
    await db.from("webhook_deliveries").update({ status: "delivered", attempts, delivered_at: now.toISOString(), last_status: r.status, last_error: null, response: r.body }).eq("id", d.id);
    await db.from("webhook_endpoints").update({ failures: 0, last_success_at: now.toISOString() }).eq("id", ep.id);
    return true;
  }
  const retry = nextAttempt(attempts, now.getTime());
  const error = r.error ?? `HTTP ${r.status}`;
  await db
    .from("webhook_deliveries")
    .update({ status: retry ? "pending" : "failed", attempts, next_attempt_at: (retry ?? now).toISOString(), last_status: r.status, last_error: error.slice(0, 300), response: r.body })
    .eq("id", d.id);
  const failures = ep.failures + 1;
  const pause = failures >= PAUSE_AFTER_FAILURES && ep.status === "active";
  await db
    .from("webhook_endpoints")
    .update({ failures, ...(pause ? { status: "paused", status_detail: `Paused after ${failures} failed deliveries in a row (last: ${error.slice(0, 120)}).` } : {}) })
    .eq("id", ep.id);
  ep.failures = failures;
  if (pause) ep.status = "paused";
  return false;
}

export type DeliveryReport = { delivered: number; failed: number; skipped: number; errors: string[] };

/** Sends the due deliveries; runs from the scheduler every minute. */
export async function deliverWebhooks(opts: { budgetMs?: number } = {}): Promise<DeliveryReport> {
  const deadline = Date.now() + (opts.budgetMs ?? 40_000);
  const db = createAdminClient();
  const report: DeliveryReport = { delivered: 0, failed: 0, skipped: 0, errors: [] };
  const endpoints = new Map<string, Endpoint | null>();
  while (Date.now() + 12_000 < deadline) {
    const { data: batch, error } = await db.rpc("claim_webhook_deliveries", { p_limit: 25 });
    if (error) {
      report.errors.push(error.message);
      break;
    }
    const due = (batch ?? []) as Delivery[];
    if (!due.length) break;
    const missing = [...new Set(due.map((d) => d.endpoint_id))].filter((id) => !endpoints.has(id));
    if (missing.length) {
      const { data } = await db.from("webhook_endpoints").select("id, url, secret, status, failures").in("id", missing);
      for (const id of missing) endpoints.set(id, (data ?? []).find((e) => e.id === id) ?? null);
    }
    // one endpoint at a time keeps events to a receiver in order; endpoints run side by side
    const byEndpoint = new Map<string, Delivery[]>();
    for (const d of due) byEndpoint.set(d.endpoint_id, [...(byEndpoint.get(d.endpoint_id) ?? []), d]);
    await Promise.all(
      [...byEndpoint].map(async ([id, list]) => {
        const ep = endpoints.get(id);
        for (const d of list) {
          if (!ep || ep.status !== "active") {
            // a paused endpoint keeps its queue for when it's resumed
            await db.from("webhook_deliveries").update({ next_attempt_at: new Date(Date.now() + 600_000).toISOString() }).eq("id", d.id);
            report.skipped++;
            continue;
          }
          try {
            if (await attempt(db, d, ep)) report.delivered++;
            else report.failed++;
          } catch (err) {
            report.errors.push(`delivery ${d.id}: ${err instanceof Error ? err.message : err}`);
          }
        }
      }),
    );
  }
  return report;
}

/** Sends a signed `ping` straight away, outside the queue: the "Send test" button. */
export async function sendTestPing(ep: Pick<Endpoint, "id" | "url" | "secret">, workspaceId: string) {
  const id = `test_${crypto.randomUUID()}`;
  const body = JSON.stringify({ id, type: "ping", created_at: new Date().toISOString(), workspace_id: workspaceId, data: { message: "Test from Outto" } });
  return postJson(ep.url, { ...signedHeaders(ep.secret, id, body), "x-outto-event": "ping" }, body);
}
