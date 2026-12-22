import { runDraftWorker } from "@/lib/ai/worker";
import { runInboundWorker } from "@/lib/inbox/process";
import { cronAuthorized } from "@/lib/cron";
import { anthropicConfigured, env } from "@/lib/env";

export const maxDuration = 300;

/**
 * Claude work, every minute (Vercel schedule in vercel.json): first new replies (label, opt-out, Slack, reply draft),
 * then pending sequence drafts with the time left.
 */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !anthropicConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and ANTHROPIC_API_KEY must be configured" }, { status: 503 });
  }
  const started = Date.now();
  const replies = await runInboundWorker({ limitMs: 290_000 });
  const drafts = await runDraftWorker({ limitMs: 290_000 - (Date.now() - started) });
  const errors = [...replies.errors, ...drafts.errors];
  if (errors.length) console.error("claude worker errors", errors);
  return Response.json({ ok: true, replies, drafts });
}

export const GET = handle;
export const POST = handle;
