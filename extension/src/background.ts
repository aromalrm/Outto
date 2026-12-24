import { findPublicIdentifier } from "./linkedin";
import type { Msg, Reply } from "./messages";

/**
 * The extension's service worker. It holds the Outto sign-in (OAuth 2.1 with PKCE, the same flow
 * MCP clients use), makes every API call, and reads the LinkedIn session cookies only when the
 * person connects an account or asked Outto to keep one connected. The cookies are sent to Outto
 * and nowhere else, and never stored by the extension.
 */

declare const DEFAULT_OUTTO_URL: string;

type Auth = {
  base: string;
  clientId: string;
  access: string;
  refresh: string;
  expiresAt: number;
};
type Settings = { base: string; keepSenderId: string | null };

const store = chrome.storage.local;
const get = async <T>(k: string) => (await store.get(k))[k] as T | undefined;
const set = (k: string, v: unknown) => store.set({ [k]: v });

async function settings(): Promise<Settings> {
  return {
    base: DEFAULT_OUTTO_URL,
    keepSenderId: null,
    ...((await get<Partial<Settings>>("settings")) ?? {}),
  };
}

// ---------------------------------------------------------------- sign-in

const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function metadata(base: string) {
  const r = await fetch(`${base}/.well-known/oauth-authorization-server`);
  if (!r.ok) throw new Error(`${base} doesn't look like Outto.`);
  return (await r.json()) as {
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint: string;
    revocation_endpoint: string;
    issuer: string;
  };
}

async function clientId(base: string, registration: string) {
  const saved = await get<{ base: string; id: string; redirect: string }>("client");
  const redirect = chrome.identity.getRedirectURL();
  if (saved?.base === base && saved.redirect === redirect) return saved.id;
  const r = await fetch(registration, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Outto browser extension",
      redirect_uris: [redirect],
      token_endpoint_auth_method: "none",
    }),
  });
  if (!r.ok) throw new Error("Outto didn't register the extension.");
  const { client_id } = (await r.json()) as { client_id: string };
  await set("client", { base, id: client_id, redirect });
  return client_id;
}

async function tokenRequest(endpoint: string, form: Record<string, string>) {
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const j = (await r.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!r.ok || !j.access_token || !j.refresh_token) throw new Error(j.error_description ?? "Sign-in failed.");
  return {
    access: j.access_token,
    refresh: j.refresh_token,
    expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 - 60_000,
  };
}

async function signIn() {
  const base = (await settings()).base.replace(/\/$/, "");
  const meta = await metadata(base);
  const id = await clientId(base, meta.registration_endpoint);
  const verifier = random(48);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const state = random(16);
  const redirect = chrome.identity.getRedirectURL();
  const url = new URL(meta.authorization_endpoint);
  for (const [k, v] of Object.entries({
    response_type: "code",
    client_id: id,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    scope: "outto",
    resource: `${base}/api/mcp`,
  }))
    url.searchParams.set(k, v);
  const back = await chrome.identity.launchWebAuthFlow({
    url: url.toString(),
    interactive: true,
  });
  if (!back) throw new Error("Sign-in was closed.");
  const q = new URL(back).searchParams;
  if (q.get("state") !== state) throw new Error("Sign-in didn't match. Try again.");
  if (q.get("iss") && q.get("iss") !== meta.issuer) throw new Error("Sign-in came from another server.");
  if (q.get("error")) throw new Error(q.get("error_description") ?? "Sign-in was declined.");
  const t = await tokenRequest(meta.token_endpoint, {
    grant_type: "authorization_code",
    code: q.get("code") ?? "",
    client_id: id,
    code_verifier: verifier,
    redirect_uri: redirect,
  });
  await set("auth", { base, clientId: id, ...t } satisfies Auth);
}

async function signOut() {
  const auth = await get<Auth>("auth");
  await store.remove("auth");
  if (auth) {
    const meta = await metadata(auth.base).catch(() => null);
    if (meta)
      await fetch(meta.revocation_endpoint, {
        method: "POST",
        body: new URLSearchParams({ token: auth.refresh }),
      }).catch(() => undefined);
  }
}

let refreshing: Promise<Auth | null> | null = null;
async function freshAuth(force = false): Promise<Auth | null> {
  const auth = await get<Auth>("auth");
  if (!auth) return null;
  if (!force && auth.expiresAt > Date.now()) return auth;
  // one refresh at a time: refresh tokens rotate, and a reused one signs everything out
  refreshing ??= (async () => {
    try {
      const meta = await metadata(auth.base);
      const t = await tokenRequest(meta.token_endpoint, {
        grant_type: "refresh_token",
        refresh_token: auth.refresh,
        client_id: auth.clientId,
      });
      const next = { ...auth, ...t };
      await set("auth", next);
      return next;
    } catch {
      await store.remove("auth");
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

class SignedOut extends Error {}

async function api<T>(path: string, body?: unknown): Promise<T> {
  let auth = await freshAuth();
  if (!auth) throw new SignedOut("Sign in to Outto first.");
  const send = (a: Auth) =>
    fetch(`${a.base}/api/extension/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${a.access}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let r = await send(auth);
  if (r.status === 401) {
    auth = await freshAuth(true);
    if (!auth) throw new SignedOut("Your Outto sign-in ended. Sign in again.");
    r = await send(auth);
  }
  const j = (await r.json().catch(() => ({}))) as {
    data?: T;
    error?: { message?: string };
  };
  if (!r.ok) throw new Error(j.error?.message ?? `Outto answered ${r.status}.`);
  return j.data as T;
}

// ---------------------------------------------------------------- LinkedIn session

const LI = "https://www.linkedin.com";
const cookie = async (name: string) => (await chrome.cookies.get({ url: LI, name }))?.value ?? null;

/** The member this browser is signed in to LinkedIn as, if LinkedIn says. Best effort. */
async function linkedinMember(): Promise<string | null> {
  const csrf = (await cookie("JSESSIONID"))?.replace(/"/g, "");
  if (!csrf) return null;
  try {
    const r = await fetch(`${LI}/voyager/api/me`, {
      credentials: "include",
      headers: {
        "csrf-token": csrf,
        "x-restli-protocol-version": "2.0.0",
        accept: "application/vnd.linkedin.normalized+json+2.1",
      },
    });
    return r.ok ? findPublicIdentifier(await r.json()) : null;
  } catch {
    return null;
  }
}

async function session() {
  const liAt = await cookie("li_at");
  if (!liAt) throw new Error("Sign in to LinkedIn in this browser first.");
  return {
    li_at: liAt,
    li_a: await cookie("li_a"),
    user_agent: navigator.userAgent,
    public_identifier: await linkedinMember(),
  };
}

type ConnectOut = { status: "connected"; senderId: string } | { status: "checkpoint"; requestId: string; type: string; help: string };

async function connect(senderId?: string, keep = true) {
  const out = await api<ConnectOut>("connect", {
    ...(await session()),
    ...(senderId ? { sender_id: senderId } : {}),
  });
  if (out.status === "connected" && keep)
    await set("settings", {
      ...(await settings()),
      keepSenderId: out.senderId,
    });
  return out;
}

/** Hourly: refresh the account this browser keeps connected, if Outto says it needs it. */
async function keepConnected() {
  const s = await settings();
  if (!s.keepSenderId || !(await get<Auth>("auth")) || !(await cookie("li_at"))) return;
  try {
    const me = await api<{ senders: { id: string; status: string }[] }>("me");
    const mine = me.senders.find((x) => x.id === s.keepSenderId);
    if (!mine) return set("settings", { ...s, keepSenderId: null });
    if (mine.status === "needs_reauth") await connect(mine.id, true);
  } catch {
    /* try again next hour */
  }
}

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("keep-connected", { periodInMinutes: 60 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("keep-connected", { periodInMinutes: 60 }));
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "keep-connected") void keepConnected();
});

// ---------------------------------------------------------------- messages from the popup and pages

async function handle(msg: Msg): Promise<unknown> {
  switch (msg.type) {
    case "status": {
      const s = await settings();
      const auth = await get<Auth>("auth");
      if (!auth) return { signedIn: false, base: s.base };
      try {
        return {
          signedIn: true,
          base: auth.base,
          keepSenderId: s.keepSenderId,
          linkedin: !!(await cookie("li_at")),
          me: await api("me"),
        };
      } catch (err) {
        if (err instanceof SignedOut) return { signedIn: false, base: s.base };
        throw err;
      }
    }
    case "setBase": {
      const base = msg.base.trim().replace(/\/$/, "");
      if (!/^https:\/\/[^/]+$/.test(base) && !/^http:\/\/localhost(:\d+)?$/.test(base))
        throw new Error("Use the address you open Outto at, like https://app.example.com.");
      await signOut();
      await set("settings", { base, keepSenderId: null });
      return { ok: true };
    }
    case "signIn":
      await signIn();
      return { ok: true };
    case "signOut":
      await signOut();
      return { ok: true };
    case "connect":
      return connect(msg.senderId, msg.keep ?? true);
    case "continue":
      return api("connect/continue", {
        request_id: msg.requestId,
        ...(msg.code ? { code: msg.code } : {}),
      });
    case "keep":
      await set("settings", {
        ...(await settings()),
        keepSenderId: msg.senderId,
      });
      return { ok: true };
    case "me":
      return api("me");
    case "addLeads":
      return api("leads", {
        list_id: msg.listId,
        list_name: msg.listName,
        page_url: msg.pageUrl,
        profiles: msg.profiles,
      });
    case "openOutto": {
      const s = await settings();
      await chrome.tabs.create({
        url: `${(await get<Auth>("auth"))?.base ?? s.base}${msg.path}`,
      });
      return { ok: true };
    }
  }
}

// what the in-page button may ask for; signing in, connecting accounts and settings stay in the popup
const FROM_PAGES = new Set<Msg["type"]>(["me", "addLeads", "openOutto"]);

chrome.runtime.onMessage.addListener((msg: Msg, sender, reply: (r: Reply) => void) => {
  // extension pages (the popup) have our own URL; content scripts have the LinkedIn page's
  const fromExtensionPage = !!sender.url?.startsWith(chrome.runtime.getURL(""));
  if (sender.id !== chrome.runtime.id || (!fromExtensionPage && !FROM_PAGES.has(msg.type))) {
    reply({ ok: false, error: "Not allowed from a page." });
    return false;
  }
  handle(msg).then(
    (data) => reply({ ok: true, data }),
    (err: unknown) =>
      reply({
        ok: false,
        error: err instanceof Error ? err.message : "Something went wrong.",
      }),
  );
  return true;
});
