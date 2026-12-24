"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, workspaceId } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { WEBHOOK_EVENT_NAMES } from "@/lib/webhooks/events";
import { newSecret } from "@/lib/webhooks/sign";
import { urlProblem } from "@/lib/webhooks/url";
import { sendTestPing } from "@/lib/webhooks/deliver";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const fields = z.object({
  url: z.string().trim().max(2000),
  description: z.string().trim().max(200).optional(),
  events: z.array(z.enum(WEBHOOK_EVENT_NAMES)).min(1, "Pick at least one event.").max(50),
});

async function admin() {
  const me = await requireUser();
  if (me.role !== "admin") return { error: "Only admins can manage webhooks." };
  if (!env.supabaseServiceKey) return { error: "SUPABASE_SECRET_KEY must be configured." };
  return { me };
}

/** The endpoint, if this person's workspace can see it; the secret comes from the server only. */
async function visibleEndpoint(id: string) {
  const { data } = await (await createClient()).from("webhook_endpoints").select("id, workspace_id, url, status").eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: full } = await createAdminClient().from("webhook_endpoints").select("id, workspace_id, url, status, secret").eq("id", id).single();
  return full;
}

function done() {
  revalidatePath("/settings");
}

export async function createWebhook(input: z.input<typeof fields>): Promise<Result<{ id: string; secret: string }>> {
  const a = await admin();
  if ("error" in a) return { ok: false, error: a.error! };
  const v = fields.safeParse(input);
  if (!v.success) return { ok: false, error: v.error.issues[0]?.message ?? "Check the fields." };
  const problem = await urlProblem(v.data.url);
  if (problem) return { ok: false, error: problem };
  const secret = newSecret();
  // people can't write endpoints directly: the server does, for the workspace they're in
  const { data, error } = await createAdminClient()
    .from("webhook_endpoints")
    .insert({ url: v.data.url, description: v.data.description || null, events: [...new Set(v.data.events)], secret, workspace_id: await workspaceId(), created_by: a.me.id })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: "Couldn't save the endpoint." };
  done();
  return { ok: true, id: data.id, secret };
}

export async function updateWebhook(id: string, input: z.input<typeof fields>): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { ok: false, error: a.error! };
  const v = fields.safeParse(input);
  if (!v.success) return { ok: false, error: v.error.issues[0]?.message ?? "Check the fields." };
  const problem = await urlProblem(v.data.url);
  if (problem) return { ok: false, error: problem };
  if (!(await visibleEndpoint(id))) return { ok: false, error: "Endpoint not found." };
  const { error } = await createAdminClient()
    .from("webhook_endpoints")
    .update({ url: v.data.url, description: v.data.description || null, events: [...new Set(v.data.events)] })
    .eq("id", id);
  if (error) return { ok: false, error: "Couldn't save the endpoint." };
  done();
  return { ok: true };
}

/** Sends a signed ping; the endpoint is enabled only if it answers 2xx. */
export async function testWebhook(id: string): Promise<Result<{ status: number | null; ms: number }>> {
  const a = await admin();
  if ("error" in a) return { ok: false, error: a.error! };
  const ep = await visibleEndpoint(id);
  if (!ep) return { ok: false, error: "Endpoint not found." };
  const problem = await urlProblem(ep.url);
  if (problem) return { ok: false, error: problem };
  const r = await sendTestPing(ep, ep.workspace_id);
  const ok = r.status != null && r.status >= 200 && r.status < 300;
  if (!ok) return { ok: false, error: `The test didn't go through: ${r.error ?? `HTTP ${r.status}`}. The endpoint stays off.` };
  await createAdminClient()
    .from("webhook_endpoints")
    .update({ status: "active", status_detail: null, failures: 0, last_success_at: new Date().toISOString() })
    .eq("id", id);
  done();
  return { ok: true, status: r.status, ms: r.ms };
}

export async function pauseWebhook(id: string, paused: boolean): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { ok: false, error: a.error! };
  const ep = await visibleEndpoint(id);
  if (!ep) return { ok: false, error: "Endpoint not found." };
  if (!paused && ep.status === "draft") return { ok: false, error: "Send a test to enable it." };
  const db = createAdminClient();
  await db.from("webhook_endpoints").update({ status: paused ? "paused" : "active", status_detail: null, ...(paused ? {} : { failures: 0 }) }).eq("id", id);
  // a resumed endpoint gets what queued up while it was paused, straight away
  if (!paused) await db.from("webhook_deliveries").update({ next_attempt_at: new Date().toISOString() }).eq("endpoint_id", id).eq("status", "pending");
  done();
  return { ok: true };
}

export async function deleteWebhook(id: string): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { ok: false, error: a.error! };
  if (!(await visibleEndpoint(id))) return { ok: false, error: "Endpoint not found." };
  await createAdminClient().from("webhook_endpoints").delete().eq("id", id);
  done();
  return { ok: true };
}

/** Shows the signing secret; `rotate` replaces it first (the old one stops working at once). */
export async function webhookSecret(id: string, rotate = false): Promise<Result<{ secret: string }>> {
  const a = await admin();
  if ("error" in a) return { ok: false, error: a.error! };
  const ep = await visibleEndpoint(id);
  if (!ep) return { ok: false, error: "Endpoint not found." };
  if (!rotate) return { ok: true, secret: ep.secret };
  const secret = newSecret();
  await createAdminClient().from("webhook_endpoints").update({ secret }).eq("id", id);
  return { ok: true, secret };
}

/** Sends a delivery again: a failed one, or a delivered one the receiver lost. */
export async function resendDelivery(id: string): Promise<Result> {
  const a = await admin();
  if ("error" in a) return { ok: false, error: a.error! };
  const { data } = await (await createClient()).from("webhook_deliveries").select("id").eq("id", id).maybeSingle();
  if (!data) return { ok: false, error: "Delivery not found." };
  await createAdminClient().from("webhook_deliveries").update({ status: "pending", attempts: 0, next_attempt_at: new Date().toISOString() }).eq("id", id);
  done();
  return { ok: true };
}
