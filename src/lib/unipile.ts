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
    headers: { "X-API-KEY": env.unipileApiKey, accept: "application/json", "content-type": "application/json", ...init.headers },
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
