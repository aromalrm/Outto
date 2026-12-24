import { createHash, randomBytes } from "node:crypto";

/** Pure OAuth 2.1 helpers for the MCP authorization server. */

export const ACCESS_PREFIX = "outto_at_";
export const REFRESH_PREFIX = "outto_rt_";
export const ACCESS_TTL_S = 3600;
export const REFRESH_TTL_S = 30 * 86_400;
export const CODE_TTL_S = 600;
export const SCOPE = "outto";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = (prefix = "") => prefix + randomBytes(32).toString("base64url");

/** RFC 7636 S256: BASE64URL(SHA256(verifier)) must equal the challenge. */
export function pkceMatches(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  return createHash("sha256").update(verifier).digest("base64url") === challenge;
}

export const validChallenge = (c: string) => /^[A-Za-z0-9_-]{43}$/.test(c);

/**
 * Where a client may send people back: https anywhere, http only to this machine (desktop apps),
 * or an app's own scheme (cursor://, vscode://). Never javascript:, data: or file:.
 */
export function redirectUriProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "not a URL";
  }
  if (u.hash) return "no fragments";
  const scheme = u.protocol.slice(0, -1);
  if (scheme === "https") return null;
  if (scheme === "http") return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ? null : "http only for localhost";
  if (["javascript", "data", "file", "vbscript", "blob", "about", "ws", "wss", "ftp"].includes(scheme)) return `${scheme}: isn't allowed`;
  return /^[a-z][a-z0-9+.-]*$/.test(scheme) ? null : "bad scheme";
}

/**
 * Exact match, except that a loopback redirect may use any port (RFC 8252 7.3):
 * desktop clients pick a free port each time.
 */
export function redirectAllowed(registered: string[], uri: string) {
  if (registered.includes(uri)) return true;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return false;
  return registered.some((r) => {
    try {
      const x = new URL(r);
      return x.protocol === "http:" && x.hostname === u.hostname && x.pathname === u.pathname && x.search === u.search;
    } catch {
      return false;
    }
  });
}

export const mcpResource = (origin: string) => `${origin}/api/mcp`;

/** A `resource` parameter (RFC 8707) must name this server's MCP endpoint, if given. */
export function resourceMatches(origin: string, resource: string | null | undefined) {
  if (!resource) return true;
  const want = mcpResource(origin);
  return resource.replace(/\/$/, "") === want || resource.replace(/\/$/, "") === origin;
}

export function authServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
    authorization_response_iss_parameter_supported: true,
  };
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResource(origin),
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [SCOPE],
    resource_name: "Outto",
  };
}

export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource/api/mcp`;

/** Adds the code (or error) and state to the client's redirect URI. */
export function redirectWith(uri: string, params: Record<string, string | undefined>) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u.toString();
}
