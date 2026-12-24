import { revokeToken } from "@/lib/oauth/server";
import { formBody, json, preflight } from "@/lib/oauth/http";
import { env } from "@/lib/env";

export async function POST(req: Request) {
  if (!env.supabaseServiceKey) return json({ error: "temporarily_unavailable" }, 503);
  const t = (await formBody(req)).get("token");
  if (t && t.length <= 200) await revokeToken(t);
  return new Response(null, { status: 200, headers: { "Access-Control-Allow-Origin": "*" } });
}
export const OPTIONS = preflight;
