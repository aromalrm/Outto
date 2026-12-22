import { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { handleClayCallback } from "@/lib/clay/run";

const MAX_BODY = 512 * 1024;

/** Clay's HTTP API column posts enriched rows here: POST {callback_url} with { outto_lead_id, ...columns }. */
export async function POST(req: Request, ctx: { params: Promise<{ run: string }> }) {
  const { run } = await ctx.params;
  const token = new URL(req.url).searchParams.get("token") ?? req.headers.get("x-outto-token") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(run) || !token) return Response.json({ error: "Unknown run or token" }, { status: 401 });
  if (!env.supabaseServiceKey) return Response.json({ error: "Server not configured" }, { status: 503 });
  const text = await req.text();
  if (text.length > MAX_BODY) return Response.json({ error: "Body too large" }, { status: 413 });
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return Response.json({ error: "Send JSON" }, { status: 400 });
  }
  const r = await handleClayCallback(createAdminClient(), run, token, payload);
  return Response.json(r.body, { status: r.status });
}
