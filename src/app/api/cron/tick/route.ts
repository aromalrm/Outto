import { runTick } from "@/lib/scheduler/tick";
import { cronAuthorized } from "@/lib/cron";
import { env, unipileConfigured } from "@/lib/env";

export const maxDuration = 60;

/** One scheduler pass. Triggered every minute by a Vercel schedule (see vercel.json). */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !unipileConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and Unipile must be configured" }, { status: 503 });
  }
  const report = await runTick();
  if (report.errors.length) console.error("tick errors", report.errors);
  return Response.json({ ok: true, ...report });
}

export const GET = handle;
export const POST = handle;
