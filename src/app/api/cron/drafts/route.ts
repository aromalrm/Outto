import { runDraftWorker } from "@/lib/ai/worker";
import { runInboundWorker } from "@/lib/inbox/process";
import { cronAuthorized } from "@/lib/cron";
import { anthropicConfigured, env } from "@/lib/env";

export const maxDuration = 300;

/**
 * Claude work, every 15 minutes (Vercel schedule in vercel.json): new replies (label, opt-out, Slack, reply draft)
 * and pending sequence drafts run side by side, so a burst of replies doesn't hold sequence drafts back.
 */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !anthropicConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and ANTHROPIC_API_KEY must be configured" }, { status: 503 });
  }
  const [replies, drafts] = await Promise.all([runInboundWorker({ limitMs: 285_000 }), runDraftWorker({ limitMs: 285_000 })]);
  const errors = [...replies.errors, ...drafts.errors];
  if (errors.length) console.error("claude worker errors", errors);
  return Response.json({ ok: true, replies, drafts });
}

export const GET = handle;
export const POST = handle;
