import { runDraftWorker } from "@/lib/ai/worker";
import { cronAuthorized } from "@/lib/cron";
import { anthropicConfigured, env } from "@/lib/env";

export const maxDuration = 300;

/** Writes pending AI drafts with Claude. Triggered every minute by a Vercel schedule (see vercel.json). */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !anthropicConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and ANTHROPIC_API_KEY must be configured" }, { status: 503 });
  }
  const report = await runDraftWorker();
  if (report.errors.length) console.error("draft worker errors", report.errors);
  return Response.json({ ok: true, ...report });
}

export const GET = handle;
export const POST = handle;
