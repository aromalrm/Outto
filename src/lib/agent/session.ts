import "server-only";
import { createClient as createJsClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";

/**
 * A short-lived Supabase session for the person an API key belongs to, so API and MCP requests
 * run under row-level security exactly like the app does. Minted server-side (an admin magic
 * link, verified at once; no email is sent) and reused per instance until shortly before it expires.
 */
const cache = new Map<string, { token: string; expiresAt: number }>();
const MARGIN_MS = 5 * 60_000;

export class SessionError extends Error {}

export async function accessTokenFor(user: { id: string; email: string }) {
  const hit = cache.get(user.id);
  if (hit && hit.expiresAt - MARGIN_MS > Date.now()) return hit.token;

  const { data: link, error } = await createAdminClient().auth.admin.generateLink({ type: "magiclink", email: user.email });
  if (error || !link?.properties?.hashed_token) throw new SessionError(`Couldn't open a session for this key: ${error?.message ?? "no token"}`);
  if (link.user?.id !== user.id) throw new SessionError("This key's owner doesn't match their sign-in account.");

  const anon = createJsClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error: verr } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  const session = data?.session;
  if (verr || !session) throw new SessionError(`Couldn't open a session for this key: ${verr?.message ?? "no session"}`);

  const expiresAt = (session.expires_at ?? Math.floor(Date.now() / 1000) + 3600) * 1000;
  cache.set(user.id, { token: session.access_token, expiresAt });
  return session.access_token;
}

/** A database client signed in as `token`'s owner, working in `workspaceId`. */
export function actorClient(token: string, workspaceId: string) {
  return createJsClient(env.supabaseUrl, env.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}`, "x-outto-workspace": workspaceId } },
  });
}
