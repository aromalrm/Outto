import "server-only";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import type { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { clayPatch, isClayWebhookUrl, resultLeadId, type ClayLead, type ClayOutbound } from "./map";

type Db = ReturnType<typeof createAdminClient>;

export const MAX_CLAY_LEADS = 500;
const CONCURRENCY = 4;
const TIMEOUT_MS = 15_000;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<unknown>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export class ClayError extends Error {}

/**
 * Posts each lead to the subroutine's Clay table. Each run gets its own callback URL with a
 * one-time token; Clay's last column posts results there (see handleClayCallback).
 */
export async function runClay(db: Db, workspaceId: string, subroutineId: string, leadIds: string[], userId: string) {
  const ids = [...new Set(leadIds)].slice(0, MAX_CLAY_LEADS);
  const host = new URL(env.appUrl).hostname;
  if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".local"))
    throw new ClayError("Clay can't send results to a local address. Set NEXT_PUBLIC_APP_URL to Outto's public URL.");
  const [{ data: sub }, { data: target }] = await Promise.all([
    db.from("clay_subroutines").select("id, name").eq("id", subroutineId).eq("workspace_id", workspaceId).maybeSingle(),
    db.rpc("clay_subroutine_target", { p_id: subroutineId }),
  ]);
  const t = target as { url?: string; token?: string | null } | null;
  if (!sub || !t?.url) throw new ClayError("That Clay subroutine doesn't exist.");
  if (!isClayWebhookUrl(t.url)) throw new ClayError("The subroutine's webhook URL isn't a Clay URL. Update it in Settings.");

  const { data: leads, error } = await db
    .from("leads")
    .select("id, full_name, first_name, last_name, title, email, linkedin_url, location, company:companies(name, domain)")
    .in("id", ids)
    .eq("workspace_id", workspaceId);
  if (error) throw new ClayError(error.message);
  if (!leads?.length) throw new ClayError("None of those leads exist.");

  const token = randomBytes(24).toString("base64url");
  const { data: run, error: runErr } = await db
    .from("clay_runs")
    .insert({ subroutine_id: sub.id, subroutine_name: sub.name, created_by: userId, lead_ids: leads.map((l) => l.id), token_hash: sha(token) })
    .select("id")
    .single();
  if (runErr) throw new ClayError(runErr.message);
  const callback = `${env.appUrl.replace(/\/$/, "")}/api/webhooks/clay/${run.id}?token=${token}`;

  let sent = 0;
  let failed = 0;
  let lastError: string | null = null;
  let halted = false;
  await pool(leads, CONCURRENCY, async (l) => {
    if (halted) return void failed++;
    const c = l.company as unknown as { name: string | null; domain: string | null } | null;
    const body: ClayOutbound = {
      outto_lead_id: l.id,
      outto_run_id: run.id,
      callback_url: callback,
      full_name: l.full_name,
      first_name: l.first_name,
      last_name: l.last_name,
      title: l.title,
      email: l.email,
      linkedin_url: l.linkedin_url,
      location: l.location,
      company_name: c?.name ?? null,
      company_domain: c?.domain ?? null,
    };
    try {
      const res = await fetch(t.url!, {
        method: "POST",
        headers: { "content-type": "application/json", ...(t.token ? { "x-clay-webhook-auth": t.token } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error",
      });
      if (res.ok) return void sent++;
      failed++;
      lastError = `Clay answered ${res.status}`;
      // a bad URL or token fails every row the same way
      if (res.status === 401 || res.status === 403 || res.status === 404) halted = true;
    } catch (e) {
      failed++;
      lastError = e instanceof Error && e.name === "TimeoutError" ? "Clay didn't answer in time" : "Couldn't reach Clay";
    }
  });
  await db.from("clay_runs").update({ sent, failed, error: lastError }).eq("id", run.id);
  await db.from("events").insert({ type: "leads.clay_sent", workspace_id: workspaceId, user_id: userId, payload: { run_id: run.id, subroutine: sub.name, sent, failed } });
  return { runId: run.id, subroutine: sub.name, sent, failed, error: lastError, skipped: ids.length - leads.length };
}

/** Applies results Clay posts back to a run's callback URL. */
export async function handleClayCallback(db: Db, runId: string, token: string, payload: unknown) {
  const { data: run } = await db.from("clay_runs").select("id, token_hash, lead_ids, expires_at, subroutine_name").eq("id", runId).maybeSingle();
  const a = Buffer.from(sha(token));
  const b = Buffer.from(run?.token_hash ?? "".padEnd(64, "0"));
  if (!run || a.length !== b.length || !timingSafeEqual(a, b)) return { status: 401, body: { error: "Unknown run or token" } };
  if (new Date(run.expires_at).getTime() < Date.now()) return { status: 410, body: { error: "This run's callback has expired" } };

  const rows = (Array.isArray(payload) ? payload : [payload]).filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r)).slice(0, 100);
  if (!rows.length) return { status: 422, body: { error: "Send a JSON object with outto_lead_id" } };
  const allowed = new Set(run.lead_ids as string[]);
  let applied = 0;
  const skipped: string[] = [];
  for (const row of rows) {
    const leadId = resultLeadId(row);
    if (!leadId || !allowed.has(leadId)) {
      skipped.push(leadId ?? "missing outto_lead_id");
      continue;
    }
    const { data: lead } = await db
      .from("leads")
      .select("id, full_name, first_name, last_name, title, email, linkedin_url, location, properties")
      .eq("id", leadId)
      .maybeSingle();
    if (!lead) {
      skipped.push(leadId);
      continue;
    }
    const { patch, properties, fields } = clayPatch(lead as ClayLead, row);
    const update: Record<string, unknown> = { ...patch, ...(properties ? { properties } : {}) };
    if (Object.keys(update).length) {
      let { error } = await db.from("leads").update(update).eq("id", leadId);
      if (error?.code === "23505") {
        // the email or LinkedIn URL belongs to another lead: keep Clay's value as a property instead
        const keep = { ...(properties ?? lead.properties ?? {}) } as Record<string, unknown>;
        if (patch.email) keep.clay_email = patch.email;
        if (patch.linkedin_url) keep.clay_linkedin_url = patch.linkedin_url;
        const rest: Record<string, unknown> = { ...patch };
        delete rest.email;
        delete rest.email_status;
        delete rest.linkedin_url;
        ({ error } = await db.from("leads").update({ ...rest, properties: keep }).eq("id", leadId));
      }
      if (error) {
        skipped.push(leadId);
        continue;
      }
    }
    await db.rpc("clay_count_result", { p_run: run.id });
    await db.from("events").insert({ type: "lead.enriched", lead_id: leadId, payload: { provider: "clay", subroutine: run.subroutine_name, run_id: run.id, fields } });
    applied++;
  }
  return { status: 200, body: { applied, skipped } };
}
