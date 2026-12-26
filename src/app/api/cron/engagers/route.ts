import { cronAuthorized, cronBudgetMs } from "@/lib/cron";
import { env, unipileConfigured } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { accessTokenFor, actorClient } from "@/lib/agent/session";
import { followEngagers } from "@/lib/leads/sources";

export const maxDuration = 300;

/**
 * Hourly (pg_cron "outto-engagers"): for each list that follows a post, import the people who
 * reacted or commented since the last look. It runs as the list's creator, in the list's
 * workspace, so it goes through the same row-level security as the app.
 */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  if (!env.supabaseServiceKey || !unipileConfigured) {
    return Response.json({ ok: false, error: "SUPABASE_SECRET_KEY and UNIPILE_* must be configured" }, { status: 503 });
  }
  const deadline = Date.now() + cronBudgetMs(req, 280_000);
  const admin = createAdminClient();
  const { data: lists, error } = await admin
    .from("lead_lists")
    .select("id, workspace_id, created_by, source")
    .eq("source->>type", "post_engagers")
    .eq("source->>follow", "true")
    .order("created_at")
    .limit(1000);
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });

  // the longest unchecked go first, so a run that hits its budget doesn't starve the rest
  const lastLook = (l: { source: unknown }) => (l.source as { last_followed_at?: string | null }).last_followed_at ?? "";
  const queue = [...(lists ?? [])].sort((a, b) => lastLook(a).localeCompare(lastLook(b)));

  let checked = 0;
  let added = 0;
  const errors: string[] = [];
  for (const l of queue) {
    if (Date.now() > deadline) break;
    const { data: owner } = await admin.from("users").select("id, email, active").eq("id", l.created_by).maybeSingle();
    if (!owner?.active || !owner.email) {
      // nobody left to run it as: stop following
      await admin.from("lead_lists").update({ source: { ...(l.source as object), follow: false } }).eq("id", l.id);
      continue;
    }
    try {
      const db = actorClient(await accessTokenFor({ id: owner.id, email: owner.email }), l.workspace_id);
      const r = await followEngagers(db, l.id, owner.id);
      checked++;
      added += r.added;
    } catch (e) {
      errors.push(`${l.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (errors.length) console.error("engagers follow errors", errors);
  return Response.json({ ok: true, checked, added, errors: errors.length });
}

export const GET = handle;
export const POST = handle;
