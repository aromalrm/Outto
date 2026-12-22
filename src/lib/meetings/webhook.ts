import "server-only";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { parseCalCom, parseCalendly, verifyCalCom, verifyCalendly, type BookingSource } from "./parse";

/** Shared handler for the Calendly and Cal.com booking webhooks. */
export async function handleBookingWebhook(req: Request, source: BookingSource) {
  const secret = env.bookingWebhookSecret;
  if (!secret || secret.length < 16 || !env.supabaseServiceKey) {
    return Response.json({ ok: false, error: "BOOKING_WEBHOOK_SECRET (16+ characters) and SUPABASE_SECRET_KEY must be set" }, { status: 503 });
  }
  const body = await req.text();
  const ok =
    source === "calendly"
      ? verifyCalendly(req.headers.get("calendly-webhook-signature"), body, secret)
      : verifyCalCom(req.headers.get("x-cal-signature-256"), body, secret);
  if (!ok) return new Response("Bad signature", { status: 401 });

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  const ev = source === "calendly" ? parseCalendly(json) : parseCalCom(json);
  // other event types (pings, routing forms) are acknowledged and ignored
  if (!ev) return Response.json({ ok: true, ignored: true });

  const { data, error } = await createAdminClient().rpc("record_booking", {
    p_source: ev.source,
    p_external_id: ev.externalId,
    p_emails: ev.attendees.map((a) => a.email),
    p_starts_at: ev.startsAt,
    p_canceled: ev.kind === "canceled",
    p_replaces: ev.replaces,
  });
  if (error) {
    console.error("record_booking", error.message);
    return Response.json({ ok: false }, { status: 500 });
  }
  const row = (data as { meeting_id: string; lead_id: string; created: boolean }[] | null)?.[0];
  return Response.json({ ok: true, matched: !!row, created: row?.created ?? false });
}
