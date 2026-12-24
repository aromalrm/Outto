import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import {
  ACCESS_PREFIX, ACCESS_TTL_S, CODE_TTL_S, REFRESH_PREFIX, REFRESH_TTL_S, SCOPE,
  pkceMatches, redirectAllowed, redirectUriProblem, resourceMatches, sha256, token, validChallenge,
} from "./core";

export class OAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
  body() {
    return { error: this.code, error_description: this.message };
  }
}

/** The origin a request came in on: Outto's own domain or an organization's custom domain. */
export function originFrom(h: Headers) {
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
  return `${proto.split(",")[0].trim()}://${host.split(",")[0].trim()}`;
}

// ---------------------------------------------------------------- registration (RFC 7591)

const registration = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().trim().max(120).optional(),
  client_uri: z.string().max(500).optional(),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

/** Registrations allowed from one address per hour: MCP clients register once per install. */
export const REGISTRATIONS_PER_HOUR = 20;

export async function registerClient(body: unknown, ip?: string | null) {
  const v = registration.safeParse(body);
  if (!v.success) throw new OAuthError("invalid_client_metadata", v.error.issues[0]?.message ?? "Invalid client metadata.");
  for (const uri of v.data.redirect_uris) {
    const problem = redirectUriProblem(uri);
    if (problem) throw new OAuthError("invalid_redirect_uri", `${uri}: ${problem}`);
  }
  const method = v.data.token_endpoint_auth_method ?? "none";
  if (method !== "none") throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method none, with PKCE) are supported.");
  const bad = (v.data.grant_types ?? []).find((g) => !["authorization_code", "refresh_token"].includes(g));
  if (bad) throw new OAuthError("invalid_client_metadata", `Unsupported grant type ${bad}.`);
  const clientUri = v.data.client_uri && /^https:\/\//.test(v.data.client_uri) ? v.data.client_uri : null;
  const client = {
    client_id: token("oc_").slice(0, 40),
    client_name: v.data.client_name || null,
    client_uri: clientUri,
    redirect_uris: v.data.redirect_uris,
  };
  const db = createAdminClient();
  if (ip) {
    const { count } = await db
      .from("oauth_clients")
      .select("client_id", { count: "exact", head: true })
      .eq("created_ip", ip)
      .gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
    if ((count ?? 0) >= REGISTRATIONS_PER_HOUR) throw new OAuthError("too_many_requests", "Too many registrations from this address. Try again in an hour.", 429);
  }
  const { error } = await db.from("oauth_clients").insert({ ...client, created_ip: ip ?? null });
  if (error) throw new OAuthError("server_error", "Couldn't register the client.", 500);
  return {
    ...client,
    client_name: client.client_name ?? undefined,
    client_uri: client.client_uri ?? undefined,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

// ---------------------------------------------------------------- authorization

export type AuthorizeParams = {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
};

export type Client = { client_id: string; client_name: string | null; client_uri: string | null; redirect_uris: string[] };

/**
 * Checks an authorization request. `fatal` errors (unknown client, unregistered redirect) are shown
 * on the page: sending people to an unchecked URL would make Outto an open redirect. The rest go
 * back to the client.
 */
export async function checkAuthorize(p: AuthorizeParams, origin: string): Promise<
  { ok: true; client: Client; redirectUri: string } | { ok: false; fatal: true; message: string } | { ok: false; fatal: false; redirectUri: string; error: string; message: string }
> {
  if (!p.client_id) return { ok: false, fatal: true, message: "The app didn't say who it is (client_id is missing)." };
  const { data: client } = await createAdminClient().from("oauth_clients").select("client_id, client_name, client_uri, redirect_uris").eq("client_id", p.client_id).maybeSingle<Client>();
  if (!client) return { ok: false, fatal: true, message: "This app isn't registered with Outto. Remove the connector and add it again." };
  const redirectUri = p.redirect_uri ?? (client.redirect_uris.length === 1 ? client.redirect_uris[0] : "");
  if (!redirectUri || !redirectAllowed(client.redirect_uris, redirectUri)) return { ok: false, fatal: true, message: "The app asked to return to an address it didn't register." };
  const back = (error: string, message: string) => ({ ok: false as const, fatal: false as const, redirectUri, error, message });
  if (p.response_type !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
  if (p.code_challenge_method !== "S256" || !p.code_challenge || !validChallenge(p.code_challenge)) return back("invalid_request", "PKCE with S256 is required.");
  if (!resourceMatches(origin, p.resource)) return back("invalid_target", "The resource isn't this Outto server.");
  if (p.scope && !p.scope.split(" ").every((s) => s === SCOPE || s === "")) return back("invalid_scope", `The only scope is "${SCOPE}".`);
  return { ok: true, client, redirectUri };
}

export async function issueCode(input: { client_id: string; redirect_uri: string; code_challenge: string; resource?: string; userId: string; workspaceId: string }) {
  const code = token();
  const { error } = await createAdminClient().from("oauth_codes").insert({
    code_hash: sha256(code),
    client_id: input.client_id,
    user_id: input.userId,
    workspace_id: input.workspaceId,
    redirect_uri: input.redirect_uri,
    code_challenge: input.code_challenge,
    resource: input.resource ?? null,
    scope: SCOPE,
    expires_at: new Date(Date.now() + CODE_TTL_S * 1000).toISOString(),
  });
  if (error) throw new Error("Couldn't create the authorization code.");
  return code;
}

// ---------------------------------------------------------------- tokens

function tokenResponse(access: string, refresh: string) {
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: SCOPE };
}

function fresh() {
  const access = token(ACCESS_PREFIX);
  const refresh = token(REFRESH_PREFIX);
  const now = Date.now();
  return {
    access,
    refresh,
    row: {
      access_hash: sha256(access),
      access_expires_at: new Date(now + ACCESS_TTL_S * 1000).toISOString(),
      refresh_hash: sha256(refresh),
      refresh_expires_at: new Date(now + REFRESH_TTL_S * 1000).toISOString(),
    },
  };
}

async function activeMember(userId: string) {
  const { data } = await createAdminClient().from("users").select("active").eq("id", userId).maybeSingle();
  return !!data?.active;
}

export async function exchangeCode(f: URLSearchParams) {
  const code = f.get("code");
  const clientId = f.get("client_id");
  const verifier = f.get("code_verifier");
  if (!code || !clientId || !verifier) throw new OAuthError("invalid_request", "code, client_id and code_verifier are required.");
  const db = createAdminClient();
  // single use: claim it before anything else
  const { data: row } = await db
    .from("oauth_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("code_hash", sha256(code))
    .is("used_at", null)
    .select("client_id, user_id, workspace_id, redirect_uri, code_challenge, resource, expires_at")
    .maybeSingle();
  if (!row) {
    // a code used twice may have been stolen: end whatever it produced (RFC 6749 4.1.2)
    const { data: used } = await db.from("oauth_codes").select("client_id, user_id, created_at").eq("code_hash", sha256(code)).maybeSingle();
    if (used) await db.from("oauth_grants").update({ revoked_at: new Date().toISOString() }).eq("client_id", used.client_id).eq("user_id", used.user_id).gte("created_at", used.created_at);
    throw new OAuthError("invalid_grant", "The code is invalid or was already used.");
  }
  if (row.client_id !== clientId) throw new OAuthError("invalid_grant", "The code belongs to another client.");
  if (new Date(row.expires_at).getTime() < Date.now()) throw new OAuthError("invalid_grant", "The code has expired.");
  const redirect = f.get("redirect_uri");
  if (redirect && redirect !== row.redirect_uri) throw new OAuthError("invalid_grant", "redirect_uri doesn't match the authorization request.");
  if (!pkceMatches(verifier, row.code_challenge)) throw new OAuthError("invalid_grant", "The code_verifier doesn't match.");
  const resource = f.get("resource");
  if (resource && row.resource && resource.replace(/\/$/, "") !== row.resource.replace(/\/$/, "")) throw new OAuthError("invalid_target", "The resource doesn't match the authorization request.");
  if (!(await activeMember(row.user_id))) throw new OAuthError("invalid_grant", "This person no longer has access to Outto.");
  const t = fresh();
  const { error } = await db.from("oauth_grants").insert({ client_id: row.client_id, user_id: row.user_id, workspace_id: row.workspace_id, scope: SCOPE, resource: row.resource, ...t.row });
  if (error) throw new OAuthError("server_error", "Couldn't issue tokens.", 500);
  await db.from("oauth_clients").update({ last_used_at: new Date().toISOString() }).eq("client_id", row.client_id);
  return tokenResponse(t.access, t.refresh);
}

export async function refreshTokens(f: URLSearchParams) {
  const refresh = f.get("refresh_token");
  const clientId = f.get("client_id");
  if (!refresh || !clientId) throw new OAuthError("invalid_request", "refresh_token and client_id are required.");
  const db = createAdminClient();
  const hash = sha256(refresh);
  const { data: grant } = await db.from("oauth_grants").select("id, client_id, user_id, refresh_expires_at, revoked_at").eq("refresh_hash", hash).maybeSingle();
  if (!grant) {
    // an old refresh token came back: someone else has the current one. End the grant.
    const { data: reused } = await db.from("oauth_grants").update({ revoked_at: new Date().toISOString() }).eq("previous_refresh_hash", hash).is("revoked_at", null).select("id");
    throw new OAuthError("invalid_grant", reused?.length ? "This refresh token was already used; the connection has been signed out." : "The refresh token is invalid.");
  }
  if (grant.client_id !== clientId) throw new OAuthError("invalid_grant", "The refresh token belongs to another client.");
  if (grant.revoked_at || new Date(grant.refresh_expires_at).getTime() < Date.now()) throw new OAuthError("invalid_grant", "The connection has ended. Connect again.");
  if (!(await activeMember(grant.user_id))) throw new OAuthError("invalid_grant", "This person no longer has access to Outto.");
  const t = fresh();
  // rotate only if nobody else rotated it first
  const { data: rotated } = await db.from("oauth_grants").update({ ...t.row, previous_refresh_hash: hash }).eq("id", grant.id).eq("refresh_hash", hash).select("id");
  if (!rotated?.length) throw new OAuthError("invalid_grant", "The refresh token was just used. Try again.");
  return tokenResponse(t.access, t.refresh);
}

/** RFC 7009: always succeeds, whether or not the token was ours. */
export async function revokeToken(tok: string) {
  const db = createAdminClient();
  const h = sha256(tok);
  const now = new Date().toISOString();
  await db.from("oauth_grants").update({ revoked_at: now }).or(`access_hash.eq.${h},refresh_hash.eq.${h}`).is("revoked_at", null);
}

/** The grant behind an access token, for the MCP endpoint. */
export async function grantForAccessToken(tok: string) {
  const { data } = await createAdminClient()
    .from("oauth_grants")
    .select("id, user_id, workspace_id, access_expires_at, revoked_at, last_used_at")
    .eq("access_hash", sha256(tok))
    .maybeSingle();
  if (!data || data.revoked_at || new Date(data.access_expires_at).getTime() < Date.now()) return null;
  return data;
}
