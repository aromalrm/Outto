"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { env, unipileConfigured } from "@/lib/env";
import { createWebhook, listWebhooks } from "@/lib/unipile";

const NAMES = { messaging: "outto-linkedin-messages", email: "outto-emails" } as const;

/** Admin: points Unipile's LinkedIn message and email webhooks at this deployment. Safe to run again. */
export async function registerInboxWebhooks(): Promise<{ ok: true; created: string[]; existing: string[] } | { ok: false; error: string }> {
  const me = await requireUser();
  if (me.role !== "admin") return { ok: false, error: "Only admins can connect the inbox." };
  if (!unipileConfigured) return { ok: false, error: "Set UNIPILE_DSN and UNIPILE_API_KEY first." };
  if (!env.unipileWebhookSecret) return { ok: false, error: "Set UNIPILE_WEBHOOK_SECRET first." };
  if (!/^https:\/\//.test(env.appUrl)) return { ok: false, error: "NEXT_PUBLIC_APP_URL must be the public https address of this deployment." };

  const url = `${env.appUrl.replace(/\/$/, "")}/api/webhooks/unipile`;
  try {
    const { items } = await listWebhooks();
    const existing = items.filter((w) => w.request_url === url).map((w) => String(w.name ?? w.source ?? w.id));
    const created: string[] = [];
    const headers = [{ key: "Unipile-Auth", value: env.unipileWebhookSecret }];
    if (!items.some((w) => w.request_url === url && w.name === NAMES.messaging)) {
      await createWebhook({ source: "messaging", name: NAMES.messaging, request_url: url, events: ["message_received"], headers });
      created.push("LinkedIn messages");
    }
    if (!items.some((w) => w.request_url === url && w.name === NAMES.email)) {
      await createWebhook({ source: "email", name: NAMES.email, request_url: url, events: ["mail_received", "mail_sent"], headers });
      created.push("Emails");
    }
    revalidatePath("/settings");
    return { ok: true, created, existing };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unipile request failed" };
  }
}
