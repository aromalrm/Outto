/** Pure helpers for inbox payloads: webhook parsing and message text cleanup. */

export type LinkedinEvent = {
  kind: "linkedin";
  accountId: string;
  chatId: string;
  messageId: string;
  text: string;
  sentAt: string;
  /** true when the connected account sent it, null when the payload doesn't say */
  fromMe: boolean | null;
  senderProviderId: string | null;
  senderName: string | null;
  /** provider ids of the other people in the chat */
  otherProviderIds: string[];
};

export type EmailEvent = {
  kind: "email";
  event: "mail_received" | "mail_sent";
  accountId: string;
  emailId: string;
  subject: string;
  text: string;
  sentAt: string;
  from: { email: string; name: string | null } | null;
  to: string[];
  /** "unipile" when sent through the API (by Outto) */
  origin: string | null;
};

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const truthy = (v: unknown) => v === true || v === 1 || v === "1" || v === "true";

function toIso(v: unknown): string {
  const s = str(v);
  const d = s ? new Date(/^\d+$/.test(s) ? Number(s) : s) : new Date();
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/** Unipile "messaging" webhook (event message_received). Null for anything else. */
export function parseMessagingWebhook(b: Record<string, unknown>): LinkedinEvent | null {
  if (b.event !== "message_received") return null;
  const accountId = str(b.account_id);
  const chatId = str(b.chat_id);
  const messageId = str(b.message_id);
  if (!accountId || !chatId || !messageId) return null;
  if (b.account_type && str(b.account_type).toUpperCase() !== "LINKEDIN") return null;
  const sender = (b.sender ?? {}) as Record<string, unknown>;
  const senderProviderId = str(sender.attendee_provider_id) || null;
  const own = str((b.account_info as Record<string, unknown> | undefined)?.user_id) || null;
  const fromMe = "is_sender" in b ? truthy(b.is_sender) : own && senderProviderId ? own === senderProviderId : null;
  const attendees = Array.isArray(b.attendees) ? (b.attendees as Record<string, unknown>[]) : [];
  const otherProviderIds = attendees
    .map((a) => str(a.attendee_provider_id))
    .filter((id) => id && id !== own && !(fromMe && id === senderProviderId));
  return {
    kind: "linkedin",
    accountId,
    chatId,
    messageId,
    text: str(b.message).trim(),
    sentAt: toIso(b.timestamp),
    fromMe,
    senderProviderId,
    senderName: str(sender.attendee_name) || null,
    otherProviderIds: [...new Set(otherProviderIds)],
  };
}

/** Unipile "email" webhook (mail_received / mail_sent). Null for anything else. */
export function parseEmailWebhook(b: Record<string, unknown>): EmailEvent | null {
  if (b.event !== "mail_received" && b.event !== "mail_sent") return null;
  const accountId = str(b.account_id);
  const emailId = str(b.email_id) || str(b.id);
  if (!accountId || !emailId) return null;
  const from = b.from_attendee as Record<string, unknown> | undefined;
  const to = Array.isArray(b.to_attendees) ? (b.to_attendees as Record<string, unknown>[]) : [];
  return {
    kind: "email",
    event: b.event,
    accountId,
    emailId,
    subject: str(b.subject),
    text: emailText(str(b.body_plain), str(b.body)),
    sentAt: toIso(b.date),
    from: from && str(from.identifier) ? { email: str(from.identifier).toLowerCase(), name: str(from.display_name) || null } : null,
    to: to.map((a) => str(a.identifier).toLowerCase()).filter(Boolean),
    origin: str(b.origin) || null,
  };
}

/** Plain text of an email: body_plain when present, else the HTML flattened. */
export function emailText(plain: string, html: string): string {
  if (plain.trim()) return plain.replace(/\r\n/g, "\n").trim();
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|li|tr|h\d|blockquote)(\s[^>]*)?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/^\n+/, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Drops the quoted history under a reply ("On … wrote:", "-----Original Message-----", "> " lines). */
export function stripQuoted(text: string): string {
  const lines = text.split("\n");
  const cut = lines.findIndex(
    (l, i) =>
      /^\s*On .{3,200}wrote:\s*$/i.test(l) ||
      (/^\s*On .{3,200}$/i.test(l) && /wrote:\s*$/i.test(lines[i + 1] ?? "")) ||
      /^\s*-{2,}\s*Original Message\s*-{2,}/i.test(l) ||
      /^\s*From:\s.+/i.test(l) && /^\s*(Sent|Date):\s/i.test(lines[i + 1] ?? ""),
  );
  const kept = (cut >= 0 ? lines.slice(0, cut) : lines).filter((l) => !/^\s*>/.test(l));
  const out = kept.join("\n").trim();
  return out || text.trim();
}

/** Stable conversation key for email: one thread per sender mailbox and lead. */
export const emailChatKey = (senderId: string, leadId: string) => `email:${senderId}:${leadId}`;

/** Starts the error on a reply whose send may have gone through; the inbox asks before sending it again. */
export const MAYBE_SENT = "This reply may have been sent";
