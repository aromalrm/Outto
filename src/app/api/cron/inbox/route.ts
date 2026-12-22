import { cronAuthorized } from "@/lib/cron";
import { env, unipileConfigured } from "@/lib/env";
import { syncInboxes } from "@/lib/inbox/ingest";
import { createAdminClient } from "@/lib/supabase/server";

export const maxDuration = 120;

/** Pulls recent LinkedIn chats and emails for each sender: a fallback for missed webhooks. */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !unipileConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and Unipile must be configured" }, { status: 503 });
  }
  const report = await syncInboxes(createAdminClient());
  if (report.errors.length) console.error("inbox sync errors", report.errors);
  return Response.json({ ok: true, ...report, inbound: report.inbound.length });
}

export const GET = handle;
export const POST = handle;
