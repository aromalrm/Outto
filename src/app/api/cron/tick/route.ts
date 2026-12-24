import { runTick } from "@/lib/scheduler/tick";
import { deliverWebhooks } from "@/lib/webhooks/deliver";
import { cronAuthorized, cronBudgetMs } from "@/lib/cron";
import { env, unipileConfigured } from "@/lib/env";

// a run keeps working for up to ~4 minutes (see runTick); a single send can take up to 60s
export const maxDuration = 300;

/**
 * One scheduler run: every minute from Supabase pg_cron, and every 15 minutes from a Vercel schedule as a backup.
 * Outgoing webhooks are delivered in the same run, side by side with the sends.
 */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey) return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY must be configured" }, { status: 503 });
  const budget = cronBudgetMs(req, 230_000);
  const [report, webhooks] = await Promise.all([
    unipileConfigured ? runTick({ budgetMs: budget }) : Promise.resolve(null),
    deliverWebhooks({ budgetMs: Math.min(budget, 50_000) }),
  ]);
  if (report?.errors.length) console.error("tick errors", report.errors);
  if (webhooks.errors.length) console.error("webhook errors", webhooks.errors);
  return Response.json({ ok: true, ...(report ?? { scheduler: "Unipile is not configured" }), webhooks: { ...webhooks, errors: webhooks.errors.length } });
}

export const GET = handle;
export const POST = handle;
