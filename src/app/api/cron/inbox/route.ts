import { cronAuthorized } from "@/lib/cron";
import { anthropicConfigured, env, unipileConfigured } from "@/lib/env";
import { syncInboxes } from "@/lib/inbox/ingest";
import { createAdminClient } from "@/lib/supabase/server";
import { processNow } from "@/lib/inbox/process";

export const maxDuration = 300;

/** Pulls recent LinkedIn chats and emails for each sender: a fallback for missed webhooks. */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !unipileConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and Unipile must be configured" }, { status: 503 });
  }
  const deadline = Date.now() + 290_000;
  const db = createAdminClient();
  const report = await syncInboxes(db);
  // replies the webhooks missed: label and draft them now rather than waiting for the drafts job
  if (anthropicConfigured && report.inbound.length) await processNow(db, report.inbound, deadline);
  if (report.errors.length) console.error("inbox sync errors", report.errors);
  return Response.json({ ok: true, ...report, inbound: report.inbound.length });
}

export const GET = handle;
export const POST = handle;
