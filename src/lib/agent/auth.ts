import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { PROFILE_COLS, type Profile } from "@/lib/session";
import { accessTokenFor, SessionError } from "./session";
import type { Actor } from "./actor";
import { hashKey, keyFromHeaders } from "./keys";
import { ACCESS_PREFIX } from "@/lib/oauth/core";
import { grantForAccessToken } from "@/lib/oauth/server";

function oauthToken(h: Headers) {
  const m = /^Bearer\s+(\S+)$/i.exec((h.get("authorization") ?? "").trim());
  return m && m[1].startsWith(ACCESS_PREFIX) && m[1].length <= 100 ? m[1] : null;
}

async function profileFor(db: ReturnType<typeof createAdminClient>, userId: string) {
  const { data } = await db.from("users").select(`${PROFILE_COLS}, active`).eq("id", userId).maybeSingle();
  const user = data as unknown as (Profile & { active: boolean }) | null;
  if (!user?.active) return null;
  const { active: _active, ...profile } = user;
  void _active;
  return profile as Profile;
}

async function sessionFor(profile: Profile): Promise<{ token: string } | { status: 503; error: string }> {
  try {
    return { token: await accessTokenFor(profile) };
  } catch (err) {
    return { status: 503 as const, error: err instanceof SessionError ? err.message : "Couldn't open a session. Try again." };
  }
}

const TOUCH_EVERY_MS = 10 * 60_000;

/** The actor for a request's API key, or why there isn't one. */
export async function authenticate(req: Request): Promise<{ actor: Actor } | { status: 401 | 503; error: string }> {
  if (!env.supabaseServiceKey) return { status: 503, error: "The API needs SUPABASE_SECRET_KEY on the server." };
  const db = createAdminClient();
  // MCP clients that connected with OAuth
  const oauth = oauthToken(req.headers);
  if (oauth) {
    const grant = await grantForAccessToken(oauth);
    if (!grant) return { status: 401, error: "The access token is invalid or has expired." };
    const profile = await profileFor(db, grant.user_id);
    if (!profile) return { status: 401, error: "This person no longer has access to Outto." };
    const last = grant.last_used_at ? new Date(grant.last_used_at).getTime() : 0;
    if (Date.now() - last > TOUCH_EVERY_MS) {
      after(async () => {
        await db.from("oauth_grants").update({ last_used_at: new Date().toISOString() }).eq("id", grant.id);
      });
    }
    const s = await sessionFor(profile);
    if (!("token" in s)) return s;
    return { actor: { user: profile, keyId: `oauth:${grant.id}`, workspaceId: grant.workspace_id, accessToken: s.token } };
  }
  const key = keyFromHeaders(req.headers);
  if (!key) return { status: 401, error: "Connect with OAuth, or send an Outto API key as `Authorization: Bearer outto_sk_…` (Settings → API keys)." };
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
