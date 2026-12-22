import { cronAuthorized } from "@/lib/cron";
import { env, hubspotConfigured } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { runHubspotSync } from "@/lib/crm/hubspot-sync";

export const maxDuration = 300;

/** Logs sends, replies, interested labels and meetings on HubSpot contacts. */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !hubspotConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and HUBSPOT_ACCESS_TOKEN must be configured" }, { status: 503 });
  }
  const report = await runHubspotSync(createAdminClient(), Date.now() + 280_000);
  if (report.errors.length) console.error("hubspot sync errors", report.errors);
  return Response.json({ ok: true, ...report, errors: report.errors.length });
}

export const GET = handle;
export const POST = handle;
