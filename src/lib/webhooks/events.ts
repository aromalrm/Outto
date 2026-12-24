/** The events a webhook endpoint can subscribe to, in the order the settings page lists them. */
export const WEBHOOK_EVENTS = [
  { name: "invite.sent", label: "Invitation sent" },
  { name: "invite.accepted", label: "Invitation accepted" },
  { name: "message.sent", label: "LinkedIn message sent" },
  { name: "voice_note.sent", label: "Voice note sent" },
  { name: "inmail.sent", label: "InMail sent" },
  { name: "email.sent", label: "Email sent" },
  { name: "reply.received", label: "Lead replied" },
  { name: "reply.labeled", label: "Reply labelled (interested, not now…)" },
  { name: "meeting.booked", label: "Meeting booked" },
  { name: "profile.visited", label: "Profile visited" },
  { name: "post.liked", label: "Post liked" },
  { name: "comment.posted", label: "Comment posted" },
  { name: "lead.tagged", label: "Tag added" },
  { name: "leads.imported", label: "Leads imported" },
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]["name"];
export const WEBHOOK_EVENT_NAMES = WEBHOOK_EVENTS.map((e) => e.name) as [WebhookEvent, ...WebhookEvent[]];

/** Retry delays after each failed attempt; after the last one the delivery is given up. */
export const RETRY_DELAYS_MS = [60_000, 600_000, 3_600_000, 21_600_000];
/** An endpoint that fails this many attempts in a row is paused. */
export const PAUSE_AFTER_FAILURES = 25;

export function nextAttempt(attempts: number, now = Date.now()): Date | null {
  const d = RETRY_DELAYS_MS[attempts - 1];
  return d == null ? null : new Date(now + d);
}
