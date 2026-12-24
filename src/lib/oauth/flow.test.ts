import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";

// a tiny in-memory stand-in for the Supabase query builder, enough for the OAuth server
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
function builder(table: string) {
  const rows = () => (tables[table] ??= []);
  let op: "select" | "update" | "insert" = "select";
  let patch: Row = {};
  const filters: ((r: Row) => boolean)[] = [];
  let returning = false;
  const run = () => {
    if (op === "insert") return { data: null, error: null };
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "update") hit.forEach((r) => Object.assign(r, patch));
    return { data: op === "update" && !returning ? null : hit.map((r) => ({ ...r })), error: null };
  };
  const b = {
    select: () => ((op === "update" ? (returning = true) : (op = "select")), b),
    insert: (row: Row) => {
      op = "insert";
      rows().push({ id: randomBytes(8).toString("hex"), created_at: new Date().toISOString(), revoked_at: null, used_at: null, last_used_at: null, previous_refresh_hash: null, ...row });
      return b;
    },
    update: (p: Row) => ((op = "update"), (patch = p), b),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
    or: (expr: string) => {
      const parts = expr.split(",").map((p) => p.split(".eq."));
      filters.push((r) => parts.some(([c, v]) => r[c] === v));
      return b;
    },
    maybeSingle: async () => {
      const r = run();
      return { data: (r.data as Row[] | null)?.[0] ?? null, error: null };
    },
    single: async () => b.maybeSingle(),
    then: (res: (v: unknown) => void) => res(run()),
  };
  return b;
}
vi.mock("@/lib/supabase/server", () => ({ createAdminClient: () => ({ from: builder }) }));

const { registerClient, checkAuthorize, issueCode, exchangeCode, refreshTokens, revokeToken, grantForAccessToken } = await import("./server");

const ORIGIN = "https://app.outto.test";
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const form = (o: Record<string, string>) => new URLSearchParams(o);

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.users = [{ id: "u1", active: true }];
});

async function connect() {
  const client = await registerClient({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
  const check = await checkAuthorize(
    { client_id: client.client_id, redirect_uri: client.redirect_uris[0], response_type: "code", code_challenge: challenge, code_challenge_method: "S256", resource: `${ORIGIN}/api/mcp` },
    ORIGIN,
  );
  expect(check.ok).toBe(true);
  const code = await issueCode({ client_id: client.client_id, redirect_uri: client.redirect_uris[0], code_challenge: challenge, resource: `${ORIGIN}/api/mcp`, userId: "u1", workspaceId: "w1" });
  return { client, code };
}

describe("OAuth flow", () => {
  it("registers, authorizes, exchanges the code and accepts the access token", async () => {
    const { client, code } = await connect();
    const t = await exchangeCode(form({ grant_type: "authorization_code", code, client_id: client.client_id, code_verifier: verifier, redirect_uri: client.redirect_uris[0] }));
    expect(t.token_type).toBe("Bearer");
    expect(t.access_token.startsWith("outto_at_")).toBe(true);
    expect(await grantForAccessToken(t.access_token)).toMatchObject({ user_id: "u1", workspace_id: "w1" });
    // stored hashed only
    expect(JSON.stringify(tables.oauth_grants)).not.toContain(t.access_token);
  });

  it("refuses a wrong verifier, a replayed code and another client's code", async () => {
    const { client, code } = await connect();
    await expect(exchangeCode(form({ code, client_id: client.client_id, code_verifier: "x".repeat(43) }))).rejects.toMatchObject({ code: "invalid_grant" });
    // the failed attempt used the code up
    await expect(exchangeCode(form({ code, client_id: client.client_id, code_verifier: verifier }))).rejects.toMatchObject({ code: "invalid_grant" });
    const second = await connect();
    await expect(exchangeCode(form({ code: second.code, client_id: client.client_id, code_verifier: verifier }))).rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("revokes what a replayed code produced", async () => {
    const { client, code } = await connect();
    const t = await exchangeCode(form({ code, client_id: client.client_id, code_verifier: verifier }));
    await expect(exchangeCode(form({ code, client_id: client.client_id, code_verifier: verifier }))).rejects.toMatchObject({ code: "invalid_grant" });
    expect(await grantForAccessToken(t.access_token)).toBeNull();
  });

  it("rotates refresh tokens and ends the connection when an old one comes back", async () => {
    const { client, code } = await connect();
    const t1 = await exchangeCode(form({ code, client_id: client.client_id, code_verifier: verifier }));
    const t2 = await refreshTokens(form({ refresh_token: t1.refresh_token, client_id: client.client_id }));
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    expect(await grantForAccessToken(t1.access_token)).toBeNull();
    expect(await grantForAccessToken(t2.access_token)).not.toBeNull();
    await expect(refreshTokens(form({ refresh_token: t1.refresh_token, client_id: client.client_id }))).rejects.toMatchObject({ code: "invalid_grant" });
    expect(await grantForAccessToken(t2.access_token)).toBeNull();
  });

  it("stops working when revoked or when the person is removed", async () => {
    const { client, code } = await connect();
    const t = await exchangeCode(form({ code, client_id: client.client_id, code_verifier: verifier }));
    tables.users[0].active = false;
    await expect(refreshTokens(form({ refresh_token: t.refresh_token, client_id: client.client_id }))).rejects.toMatchObject({ code: "invalid_grant" });
    tables.users[0].active = true;
    await revokeToken(t.refresh_token);
    expect(await grantForAccessToken(t.access_token)).toBeNull();
  });

  it("never redirects to an unregistered address", async () => {
    const client = await registerClient({ redirect_uris: ["https://claude.ai/cb"] });
    const bad = await checkAuthorize({ client_id: client.client_id, redirect_uri: "https://evil.example/cb", response_type: "code", code_challenge: challenge, code_challenge_method: "S256" }, ORIGIN);
    expect(bad).toMatchObject({ ok: false, fatal: true });
    const noPkce = await checkAuthorize({ client_id: client.client_id, redirect_uri: "https://claude.ai/cb", response_type: "code" }, ORIGIN);
    expect(noPkce).toMatchObject({ ok: false, fatal: false, error: "invalid_request" });
    const otherResource = await checkAuthorize({ client_id: client.client_id, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", resource: "https://other.example/mcp" }, ORIGIN);
    expect(otherResource).toMatchObject({ ok: false, error: "invalid_target" });
    await expect(registerClient({ redirect_uris: ["javascript:alert(1)"] })).rejects.toMatchObject({ code: "invalid_redirect_uri" });
    await expect(registerClient({ redirect_uris: ["https://a.example/cb"], token_endpoint_auth_method: "client_secret_basic" })).rejects.toMatchObject({ code: "invalid_client_metadata" });
  });
});
