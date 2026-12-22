import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { completeConnect, updateSenderStatus } from "@/lib/services/senders";
import { createAdminClient } from "@/lib/supabase/server";
import { ingestEmail, ingestLinkedin } from "@/lib/inbox/ingest";
import { parseEmailWebhook, parseMessagingWebhook } from "@/lib/inbox/parse";

function validSecret(given: string | null) {
  if (!env.unipileWebhookSecret || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(env.unipileWebhookSecret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Receives:
 *  - hosted-auth notify callbacks: { status: "CREATION_SUCCESS" | "RECONNECTED", account_id, name }
 *  - account status webhooks:      { AccountStatus: { account_id, message } }
 *  - messaging webhooks:           { event: "message_received", account_id, chat_id, message_id, message, sender, ... }
 *  - email webhooks:               { event: "mail_received" | "mail_sent", account_id, email_id, from_attendee, ... }
 * Messages are stored idempotently, so Unipile retries and the 5-minute sync can't double them.
 */
export async function POST(request: NextRequest) {
  const secret = request.nextUrl.searchParams.get("secret") ?? request.headers.get("unipile-auth");
  if (!validSecret(secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "bad json" }, { status: 400 });

  try {
    if (typeof body.account_id === "string" && typeof body.name === "string") {
      const status = String(body.status ?? "");
      if (status === "CREATION_SUCCESS" || status === "RECONNECTED") {
        await completeConnect(body.name, body.account_id);
      }
      return NextResponse.json({ ok: true });
    }
    const li = parseMessagingWebhook(body);
    const em = li ? null : parseEmailWebhook(body);
    if (li || em) {
      const db = createAdminClient();
      const r = li ? await ingestLinkedin(db, li) : await ingestEmail(db, em!);
      return NextResponse.json({ ok: true, status: r.status });
    }
    const acct = body.AccountStatus as { account_id?: string; message?: string } | undefined;
    if (acct?.account_id && acct.message) {
      await updateSenderStatus(acct.account_id, acct.message);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ ok: true, ignored: true });
  } catch (e) {
    console.error("unipile webhook failed", e);
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
}
