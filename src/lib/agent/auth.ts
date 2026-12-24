import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { PROFILE_COLS, type Profile } from "@/lib/session";
import { accessTokenFor, SessionError } from "./session";
import type { Actor } from "./actor";
import { hashKey, keyFromHeaders } from "./keys";

const TOUCH_EVERY_MS = 10 * 60_000;

/** The actor for a request's API key, or why there isn't one. */
export async function authenticate(req: Request): Promise<{ actor: Actor } | { status: 401 | 503; error: string }> {
  if (!env.supabaseServiceKey) return { status: 503, error: "The API needs SUPABASE_SECRET_KEY on the server." };
  const key = keyFromHeaders(req.headers);
  if (!key) return { status: 401, error: "Send an Outto API key as `Authorization: Bearer outto_sk_…`. Create one in Settings → API keys." };
  const db = createAdminClient();
  const { data } = await db
    .from("api_keys")
    .select(`id, last_used_at, workspace_id, user:users(${PROFILE_COLS}, active)`)
    .eq("key_hash", hashKey(key))
    .is("revoked_at", null)
    .maybeSingle();
  const user = data?.user as unknown as (Profile & { active: boolean }) | null;
  if (!data || !user?.active) return { status: 401, error: "This API key isn't valid. It may have been revoked, or its owner removed." };

  const last = data.last_used_at ? new Date(data.last_used_at).getTime() : 0;
  if (Date.now() - last > TOUCH_EVERY_MS) {
    after(async () => {
      await db.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
    });
  }
  const { active: _active, ...profile } = user;
  void _active;
  let accessToken: string;
  try {
    accessToken = await accessTokenFor(profile);
  } catch (err) {
    return { status: 503, error: err instanceof SessionError ? err.message : "Couldn't open a session for this key. Try again." };
  }
  // the workspace is checked again by the database on every query: a key whose owner lost access sees nothing
  return { actor: { user: profile, keyId: data.id, workspaceId: data.workspace_id, accessToken } };
}
