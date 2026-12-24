import { exchangeCode, OAuthError, refreshTokens } from "@/lib/oauth/server";
import { formBody, json, oauthFailure, preflight } from "@/lib/oauth/http";
import { env } from "@/lib/env";

export async function POST(req: Request) {
  if (!env.supabaseServiceKey) return json({ error: "temporarily_unavailable", error_description: "SUPABASE_SECRET_KEY must be configured." }, 503);
  const f = await formBody(req);
  try {
    const grant = f.get("grant_type");
    if (grant === "authorization_code") return json(await exchangeCode(f));
    if (grant === "refresh_token") return json(await refreshTokens(f));
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch (err) {
    return oauthFailure(err);
  }
}
export const OPTIONS = preflight;
