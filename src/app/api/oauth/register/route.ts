import { registerClient } from "@/lib/oauth/server";
import { json, oauthFailure, preflight } from "@/lib/oauth/http";
import { env } from "@/lib/env";

/** Dynamic client registration (RFC 7591): how Claude, ChatGPT and other MCP clients sign up. */
export async function POST(req: Request) {
  if (!env.supabaseServiceKey) return json({ error: "temporarily_unavailable", error_description: "SUPABASE_SECRET_KEY must be configured." }, 503);
  const body = await req.json().catch(() => null);
  try {
    // Vercel sets x-real-ip; the first x-forwarded-for entry elsewhere
    const ip = (req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim().slice(0, 64) || null;
    return json(await registerClient(body, ip), 201);
  } catch (err) {
    return oauthFailure(err);
  }
}
export const OPTIONS = preflight;
