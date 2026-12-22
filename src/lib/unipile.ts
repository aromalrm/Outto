import "server-only";
import { env, unipileConfigured } from "@/lib/env";

/** Minimal Unipile REST client. Docs: https://developer.unipile.com */

export class UnipileError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!unipileConfigured) throw new UnipileError(0, "Unipile is not configured (UNIPILE_DSN, UNIPILE_API_KEY).");
  const res = await fetch(`${env.unipileDsn.replace(/\/$/, "")}/api/v1${path}`, {
    ...init,
    headers: {
      "X-API-KEY": env.unipileApiKey,
      accept: "application/json",
      // multipart bodies set their own boundary
      ...(init.body instanceof FormData ? {} : { "content-type": "application/json" }),
      ...init.headers,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new UnipileError(res.status, `Unipile ${res.status}: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

export type HostedProvider = "LINKEDIN" | "GOOGLE" | "OUTLOOK" | "MAIL";

export async function createHostedAuthLink(opts: {
  providers: HostedProvider[];
  /** echoed back to notify_url; we pass our connect_request id */
  name: string;
  notifyUrl: string;
  successUrl: string;
  failureUrl: string;
  reconnectAccountId?: string;
}) {
  const expiresOn = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  return call<{ object: string; url: string }>("/hosted/accounts/link", {
    method: "POST",
    body: JSON.stringify({
      type: opts.reconnectAccountId ? "reconnect" : "create",
      ...(opts.reconnectAccountId ? { reconnect_account: opts.reconnectAccountId } : {}),
      providers: opts.providers,
      api_url: env.unipileDsn,
      expiresOn,
      name: opts.name,
      notify_url: opts.notifyUrl,
      success_redirect_url: opts.successUrl,
      failure_redirect_url: opts.failureUrl,
    }),
  });
}

export type UnipileAccount = {
  id: string;
  type: string; // LINKEDIN | GOOGLE_OAUTH | OUTLOOK | MAIL | ...
  name?: string;
  connection_params?: {
    im?: { username?: string; publicIdentifier?: string; premiumFeatures?: string[] };
    mail?: { username?: string };
  };
  sources?: { id: string; status: string }[];
};

export function getAccount(id: string) {
  return call<UnipileAccount>(`/accounts/${encodeURIComponent(id)}`);
}

export type SearchPage<T> = {
  object?: string;
  items: T[];
  cursor?: string | null;
  paging?: { start?: number; page_count?: number; total_count?: number | null };
};

/**
 * People search through a connected LinkedIn account. Unipile accepts a LinkedIn
 * search URL as-is (classic, Sales Navigator or Recruiter) and pages with a cursor.
 */
export function searchLinkedinPeople<T>(opts: {
  accountId: string;
  api: "classic" | "sales_navigator" | "recruiter";
  url: string;
  cursor?: string | null;
  limit: number;
}) {
  const q = new URLSearchParams({ account_id: opts.accountId, limit: String(opts.limit) });
  if (opts.cursor) q.set("cursor", opts.cursor);
  return call<SearchPage<T>>(`/linkedin/search?${q}`, {
    method: "POST",
    body: JSON.stringify({ api: opts.api, category: "people", url: opts.url }),
  });
}

// ---------------------------------------------------------------- actions used by the scheduler

export type UnipileProfile = {
  provider_id?: string;
  public_identifier?: string;
  first_name?: string;
  last_name?: string;
  headline?: string;
  location?: string;
  network_distance?: "FIRST_DEGREE" | "SECOND_DEGREE" | "THIRD_DEGREE" | "OUT_OF_NETWORK" | string;
};

/** Profile lookup by public id or provider id. LinkedIn records it as a profile view. */
export function getLinkedinProfile(accountId: string, identifier: string) {
  const q = new URLSearchParams({ account_id: accountId });
  return call<UnipileProfile>(`/users/${encodeURIComponent(identifier)}?${q}`);
}

/** Full profile with experience and about. Also a profile view on LinkedIn. */
export function getLinkedinProfileFull(accountId: string, identifier: string, signal?: AbortSignal) {
  const q = new URLSearchParams({ account_id: accountId, linkedin_sections: "*" });
  return call<UnipileProfile & Record<string, unknown>>(`/users/${encodeURIComponent(identifier)}?${q}`, { signal });
}

/** A member's recent posts; identifier must be the provider id. */
export function listLinkedinPosts(accountId: string, providerId: string, limit = 5, signal?: AbortSignal) {
  const q = new URLSearchParams({ account_id: accountId, limit: String(limit) });
  return call<{ items: Record<string, unknown>[] }>(`/users/${encodeURIComponent(providerId)}/posts?${q}`, { signal });
}

export function sendLinkedinInvite(accountId: string, providerId: string, message?: string | null) {
  return call<{ object?: string; invitation_id?: string }>("/users/invite", {
    method: "POST",
    body: JSON.stringify({ account_id: accountId, provider_id: providerId, ...(message ? { message } : {}) }),
  });
}

/** Starts (or continues) a 1:1 LinkedIn chat with a message. */
export function sendLinkedinMessage(accountId: string, providerId: string, text: string) {
  const form = new FormData();
  form.set("account_id", accountId);
  form.append("attendees_ids", providerId);
  form.set("text", text);
  return call<{ object?: string; chat_id?: string; message_id?: string }>("/chats", { method: "POST", body: form });
}

export function sendEmail(opts: {
  accountId: string;
  to: { email: string; name?: string | null };
  subject: string;
  html: string;
  replyTo?: string | null;
  trackingKey: string;
}) {
  const form = new FormData();
  form.set("account_id", opts.accountId);
  form.set("subject", opts.subject);
  form.set("body", opts.html);
  form.set("to", JSON.stringify([{ identifier: opts.to.email, display_name: opts.to.name ?? opts.to.email }]));
  if (opts.replyTo) form.set("reply_to", opts.replyTo);
  form.set("tracking_options", JSON.stringify({ label: opts.trackingKey }));
  return call<{ object?: string; tracking_id?: string; provider_id?: string }>("/emails", { method: "POST", body: form });
}

export type UnipileRelation = { member_id?: string; public_identifier?: string; public_profile_url?: string; created_at?: number | string };

/** Most recent first-degree connections. */
export function listLinkedinRelations(accountId: string, limit = 100) {
  const q = new URLSearchParams({ account_id: accountId, limit: String(limit) });
  return call<{ items: UnipileRelation[]; cursor?: string | null }>(`/users/relations?${q}`);
}
