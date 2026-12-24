import { registerClient } from "@/lib/oauth/server";
import { json, oauthFailure, preflight } from "@/lib/oauth/http";
import { env } from "@/lib/env";

/** Dynamic client registration (RFC 7591): how Claude, ChatGPT and other MCP clients sign up. */
export async function POST(req: Request) {
  if (!env.supabaseServiceKey) return json({ error: "temporarily_unavailable", error_description: "SUPABASE_SECRET_KEY must be configured." }, 503);
  const body = await req.json().catch(() => null);
  try {
    return json(await registerClient(body), 201);
  } catch (err) {
    return oauthFailure(err);
  }
}
export const OPTIONS = preflight;
