import { runTick } from "@/lib/scheduler/tick";
import { cronAuthorized, cronBudgetMs } from "@/lib/cron";
import { env, unipileConfigured } from "@/lib/env";

// a run keeps working for up to ~4 minutes (see runTick); a single send can take up to 60s
export const maxDuration = 300;

/** One scheduler run: every minute from Supabase pg_cron, and every 15 minutes from a Vercel schedule as a backup. */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !unipileConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and Unipile must be configured" }, { status: 503 });
  }
  const report = await runTick({ budgetMs: cronBudgetMs(req, 230_000) });
  if (report.errors.length) console.error("tick errors", report.errors);
  return Response.json({ ok: true, ...report });
}

export const GET = handle;
export const POST = handle;
