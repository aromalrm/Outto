import { createHmac, timingSafeEqual } from "node:crypto";

/** Pure helpers for Calendly and Cal.com booking webhooks. */

export type BookingSource = "calendly" | "cal_com";
export type BookingEvent = {
  source: BookingSource;
  kind: "created" | "canceled";
  /** stable id of the booking (Calendly invitee URI, Cal.com booking uid) */
  externalId: string;
  /** the booking this one replaces, when the provider says so */
  replaces: string | null;
  attendees: { email: string; name: string | null }[];
  startsAt: string | null;
};

const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");

/** Calendly: `Calendly-Webhook-Signature: t=<unix>,v1=<hex hmac of "t.body">`, within 5 minutes. */
export function verifyCalendly(header: string | null, body: string, secret: string, nowMs = Date.now()) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(nowMs / 1000 - t) > 300) return false;
  return safeEq(hmac(secret, `${parts.t}.${body}`), parts.v1);
}

/** Cal.com: `X-Cal-Signature-256: <hex hmac of body>`. */
export function verifyCalCom(header: string | null, body: string, secret: string) {
  if (!header || !secret) return false;
  return safeEq(hmac(secret, body), header.trim().replace(/^sha256=/, ""));
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

export function parseCalendly(json: unknown): BookingEvent | null {
  const root = obj(json);
  const p = obj(root.payload);
  const kind = root.event === "invitee.created" ? "created" : root.event === "invitee.canceled" ? "canceled" : null;
  const email = str(p.email);
  const id = str(p.uri);
  if (!kind || !email || !id) return null;
  return {
    source: "calendly",
    kind,
    externalId: id,
    replaces: str(p.old_invitee),
    attendees: [{ email: email.toLowerCase(), name: str(p.name) }],
    startsAt: str(obj(p.scheduled_event).start_time),
  };
}

export function parseCalCom(json: unknown): BookingEvent | null {
  const root = obj(json);
  const p = obj(root.payload);
  const trigger = str(root.triggerEvent);
  const kind = trigger === "BOOKING_CREATED" || trigger === "BOOKING_RESCHEDULED" ? "created" : trigger === "BOOKING_CANCELLED" ? "canceled" : null;
  const id = str(p.uid);
  const attendees = (Array.isArray(p.attendees) ? p.attendees : [])
    .map((a) => ({ email: str(obj(a).email)?.toLowerCase() ?? "", name: str(obj(a).name) }))
    .filter((a) => a.email);
  if (!kind || !id || !attendees.length) return null;
  return {
    source: "cal_com",
    kind,
    externalId: id,
    replaces: trigger === "BOOKING_RESCHEDULED" ? str(p.rescheduleUid) ?? str(p.fromReschedule) : null,
    attendees,
    startsAt: str(p.startTime),
  };
}
