import "server-only";
import { env, unipileConfigured } from "@/lib/env";

/** Minimal Unipile REST client. Docs: https://developer.unipile.com */

export class UnipileError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * True when a failed send certainly didn't go out: Outto refused it, or Unipile answered with a
 * client error. Timeouts, dropped connections and 5xx answers may have sent it.
 */
export function definitelyNotSent(err: unknown) {
  return err instanceof UnipileError && (err.status === 0 || (err.status >= 400 && err.status < 500));
}

const TIMEOUT_MS = 60_000;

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
    // a hung request would otherwise hold the whole tick until the function is killed
    signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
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

/** Disconnects the account from Unipile (it stops syncing and stops being billed). Already gone counts as done. */
export async function deleteAccount(id: string) {
  try {
    await call(`/accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch (err) {
    if (err instanceof UnipileError && err.status === 404) return;
    throw err;
  }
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
  /** a pasted search URL, or the filters of a built search (Find Leads) */
  url?: string;
  params?: Record<string, unknown>;
  cursor?: string | null;
  limit: number;
}) {
  const q = new URLSearchParams({ account_id: opts.accountId, limit: String(opts.limit) });
  // the cursor carries the search it came from
  if (opts.cursor) q.set("cursor", opts.cursor);
  const body = opts.url ? { api: opts.api, category: "people", url: opts.url } : { ...opts.params, api: opts.api, category: "people" };
  return call<SearchPage<T>>(`/linkedin/search?${q}`, { method: "POST", body: JSON.stringify(body) });
}

export type SearchParameter = { id: string; title?: string; name?: string };

/** LinkedIn filters take ids, not text: look up locations, industries and the like by name. */
export function searchLinkedinParameters(opts: {
  accountId: string;
  type: "LOCATION" | "REGION" | "INDUSTRY" | "COMPANY" | "JOB_TITLE" | "SCHOOL";
  keywords: string;
  service?: "CLASSIC" | "SALES_NAVIGATOR";
  limit?: number;
}) {
  const q = new URLSearchParams({
    account_id: opts.accountId,
    type: opts.type,
    keywords: opts.keywords,
    limit: String(opts.limit ?? 10),
    service: opts.service ?? "CLASSIC",
  });
  return call<{ items: SearchParameter[] }>(`/linkedin/search/parameters?${q}`);
}

/** A post by the id in its URL (activity id or urn); the result's `social_id` is what reactions and comments need. */
export function getLinkedinPost(accountId: string, identifier: string) {
  const q = new URLSearchParams({ account_id: accountId });
  return call<UnipilePost & { reaction_counter?: number; comment_counter?: number }>(`/posts/${encodeURIComponent(identifier)}?${q}`);
}

/** Someone who reacted to a post. Shapes vary a little, so every field is optional. */
export type PostReaction = {
  value?: string;
  author?: {
    id?: string | null;
    name?: string | null;
    headline?: string | null;
    profile_url?: string | null;
    public_identifier?: string | null;
    network_distance?: string | null;
    type?: string | null;
  } | null;
};

export function listPostReactions(accountId: string, socialId: string, cursor?: string | null, limit = 100) {
  const q = new URLSearchParams({ account_id: accountId, limit: String(limit) });
  if (cursor) q.set("cursor", cursor);
  return call<{ items: PostReaction[]; cursor?: string | null }>(`/posts/${encodeURIComponent(socialId)}/reactions?${q}`);
}

export type PostComment = {
  id?: string;
  text?: string;
  date?: string;
  author?: string | null;
  author_details?: { id?: string | null; headline?: string | null; profile_url?: string | null; network_distance?: string | null } | null;
};

export function listPostComments(accountId: string, socialId: string, cursor?: string | null, limit = 100) {
  const q = new URLSearchParams({ account_id: accountId, limit: String(limit) });
  if (cursor) q.set("cursor", cursor);
  return call<{ items: PostComment[]; cursor?: string | null; total_items?: number | null }>(`/posts/${encodeURIComponent(socialId)}/comments?${q}`);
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
  is_open_profile?: boolean;
  open_profile?: boolean;
  is_premium?: boolean;
  premium?: boolean;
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

/** A member's post as Unipile v1 lists it. `social_id` is the id every post action needs. */
export type UnipilePost = {
  id?: string;
  social_id?: string;
  text?: string;
  parsed_datetime?: string;
  date?: string;
  is_repost?: boolean;
  share_url?: string;
  author?: { public_identifier?: string | null; id?: string | null; name?: string; is_company?: boolean };
};

/** Likes a post (or a comment on it). Use the post's `social_id`. */
export function reactToPost(accountId: string, socialId: string, reaction: "like" | "celebrate" | "support" | "love" | "insightful" | "funny" = "like") {
  return call<{ object?: string }>("/posts/reaction", {
    method: "POST",
    body: JSON.stringify({ account_id: accountId, post_id: socialId, reaction_type: reaction }),
  });
}

/** Comments on a post, or replies to one of its comments. Use the post's `social_id`. */
export function commentOnPost(accountId: string, socialId: string, text: string, replyToCommentId?: string | null) {
  return call<{ object?: string; comment_id?: string }>(`/posts/${encodeURIComponent(socialId)}/comments`, {
    method: "POST",
    body: JSON.stringify({ account_id: accountId, text, ...(replyToCommentId ? { comment_id: replyToCommentId } : {}) }),
  });
}

/**
 * Sends an InMail through the classic LinkedIn API. To an Open Profile it uses no credits;
 * otherwise it needs a Premium account with InMail credits.
 */
export function sendLinkedinInMail(accountId: string, providerId: string, subject: string, text: string) {
  const form = new FormData();
  form.set("account_id", accountId);
  form.append("attendees_ids", providerId);
  form.set("text", text);
  if (subject.trim()) form.set("subject", subject.trim());
  form.set("linkedin[api]", "classic");
  form.set("linkedin[inmail]", "true");
  return call<{ object?: string; chat_id?: string; message_id?: string }>("/chats", { method: "POST", body: form });
}

/** LinkedIn's weekly invitation limit (or a similar volume cap) as Unipile reports it. */
export function isLinkedinLimitError(err: unknown) {
  return err instanceof UnipileError && err.status === 422 && /limit_exceeded|limit exceeded|weekly limit|too many/i.test(err.message);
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

/**
 * Sends a LinkedIn voice note: in the existing chat when there is one, else in a new chat.
 * LinkedIn caps voice notes at one minute.
 */
export function sendLinkedinVoice(
  accountId: string,
  target: { chatId: string } | { providerId: string },
  file: { bytes: Buffer; filename: string; type: string },
) {
  const form = new FormData();
  form.set("account_id", accountId);
  form.set("voice_message", new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.filename);
  if ("chatId" in target) {
    return call<{ object?: string; message_id?: string; chat_id?: string }>(`/chats/${encodeURIComponent(target.chatId)}/messages`, { method: "POST", body: form });
  }
  form.append("attendees_ids", target.providerId);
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

export type UnipileRelation = {
  member_id?: string;
  public_identifier?: string;
  public_profile_url?: string;
  first_name?: string;
  last_name?: string;
  headline?: string;
  created_at?: number | string;
};

/** Most recent first-degree connections. */
export function listLinkedinRelations(accountId: string, limit = 100, cursor?: string | null) {
  const q = new URLSearchParams({ account_id: accountId, limit: String(limit) });
  if (cursor) q.set("cursor", cursor);
  return call<{ items: UnipileRelation[]; cursor?: string | null }>(`/users/relations?${q}`);
}

// ---------------------------------------------------------------- inbox (phase 4)
// Shapes follow Unipile's official Node SDK types (unipile-node-sdk 1.10).

export type UnipileChat = {
  id: string;
  account_id: string;
  provider_id?: string;
  type?: number; // 0 single, 1 group
  attendee_provider_id?: string;
  timestamp?: string | null;
  name?: string | null;
};

export type UnipileMessage = {
  id: string;
  /** read receipt: 1 once the other side has seen it (LinkedIn) */
  seen?: 0 | 1 | boolean;
  chat_id: string;
  provider_id?: string;
  text: string | null;
  sender_id?: string;
  is_sender: 0 | 1 | boolean;
  is_event?: 0 | 1 | boolean;
  hidden?: 0 | 1 | boolean;
  timestamp: string;
};

export type UnipileAttendee = { display_name?: string; identifier: string; identifier_type?: string };

export type UnipileEmail = {
  id: string;
  account_id: string;
  provider_id?: string;
  message_id?: string;
  thread_id?: string;
  subject?: string;
  body?: string;
  body_plain?: string;
  date: string;
  role?: string;
  origin?: "unipile" | "external";
  tracking_id?: string;
  from_attendee?: UnipileAttendee;
  to_attendees?: UnipileAttendee[];
  in_reply_to?: { message_id: string; id: string };
};

type Page<T> = { items: T[]; cursor?: string | null };

export function listChats(opts: { accountId: string; after?: string; limit?: number; cursor?: string | null }) {
  const q = new URLSearchParams({ account_id: opts.accountId, limit: String(opts.limit ?? 50) });
  if (opts.after) q.set("after", opts.after);
  if (opts.cursor) q.set("cursor", opts.cursor);
  return call<Page<UnipileChat>>(`/chats?${q}`);
}

export function getChat(chatId: string) {
  return call<UnipileChat>(`/chats/${encodeURIComponent(chatId)}`);
}

export function listChatMessages(chatId: string, opts: { after?: string; limit?: number } = {}) {
  const q = new URLSearchParams({ limit: String(opts.limit ?? 50) });
  if (opts.after) q.set("after", opts.after);
  return call<Page<UnipileMessage>>(`/chats/${encodeURIComponent(chatId)}/messages?${q}`);
}

/** Replies in an existing LinkedIn chat. */
export function sendChatMessage(chatId: string, text: string) {
  const form = new FormData();
  form.set("text", text);
  return call<{ object?: string; message_id?: string }>(`/chats/${encodeURIComponent(chatId)}/messages`, { method: "POST", body: form });
}

export function listEmails(opts: { accountId: string; role?: string; after?: string; limit?: number; cursor?: string | null }) {
  const q = new URLSearchParams({ account_id: opts.accountId, limit: String(opts.limit ?? 50) });
  if (opts.role) q.set("role", opts.role);
  if (opts.after) q.set("after", opts.after);
  if (opts.cursor) q.set("cursor", opts.cursor);
  return call<Page<UnipileEmail>>(`/emails?${q}`);
}

export function getEmail(emailId: string) {
  return call<UnipileEmail>(`/emails/${encodeURIComponent(emailId)}`);
}

export type UnipileWebhook = { id: string; request_url: string; source?: string; enabled?: boolean };

export function listWebhooks() {
  return call<{ items: (UnipileWebhook & Record<string, unknown>)[] }>(`/webhooks`);
}

export function createWebhook(body: {
  source: "messaging" | "email";
  request_url: string;
  name: string;
  events: string[];
  headers: { key: string; value: string }[];
}) {
  return call<{ object?: string; webhook_id: string }>(`/webhooks`, { method: "POST", body: JSON.stringify({ ...body, format: "json" }) });
}

/** A LinkedIn session from a browser: li_at, li_a for Sales Navigator / Recruiter, and that browser's user agent. */
export type LinkedinCookies = { liAt: string; liA?: string | null; userAgent: string };

export type AuthOutcome =
  | { object: "AccountCreated" | "AccountReconnected"; account_id: string }
  | { object: "Checkpoint"; account_id: string; checkpoint: { type: string } };

const cookieBody = (c: LinkedinCookies) => ({
  provider: "LINKEDIN",
  access_token: c.liAt,
  ...(c.liA ? { premium_token: c.liA } : {}),
  user_agent: c.userAgent,
});

/** Connects a LinkedIn account from its browser cookies; Unipile adds its own residential proxy. */
export function connectLinkedinCookies(c: LinkedinCookies) {
  return call<AuthOutcome>("/accounts", { method: "POST", body: JSON.stringify(cookieBody(c)) });
}

/** Refreshes the session of an account Outto already has, keeping its Unipile id. */
export function reconnectLinkedinCookies(accountId: string, c: LinkedinCookies) {
  return call<AuthOutcome>(`/accounts/${encodeURIComponent(accountId)}`, { method: "POST", body: JSON.stringify(cookieBody(c)) });
}

/** Answers a 2FA or OTP checkpoint. */
export function solveLinkedinCheckpoint(accountId: string, code: string) {
  return call<AuthOutcome>("/accounts/checkpoint", { method: "POST", body: JSON.stringify({ provider: "LINKEDIN", account_id: accountId, code }) });
}

/** The account if it's connected now; null while LinkedIn still waits (e.g. approval in the mobile app). */
export async function accountIfReady(accountId: string, waitMs = 8000) {
  try {
    return await call<UnipileAccount>(`/accounts/${encodeURIComponent(accountId)}`, { signal: AbortSignal.timeout(waitMs) });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return null;
    if (err instanceof UnipileError && err.status === 404) return null;
    throw err;
  }
}
