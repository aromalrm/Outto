"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, workspaceId } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { ClayError, MAX_CLAY_LEADS, runClay } from "@/lib/clay/run";
import { isClayWebhookUrl } from "@/lib/clay/map";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const notReady = () => (env.supabaseServiceKey ? null : "Add SUPABASE_SECRET_KEY to use Clay.");

const SaveIn = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  webhook_url: z.string().trim().max(1000).optional(),
  auth_token: z.string().trim().max(500).optional(),
});

/** Admins add or edit a Clay subroutine. The webhook URL and token go to Supabase Vault. */
export async function saveClaySubroutine(input: z.input<typeof SaveIn>): Promise<Result<{ id: string }>> {
  const me = await requireUser();
  if (me.role !== "admin") return { ok: false, error: "Only admins can set up Clay." };
  const missing = notReady();
  if (missing) return { ok: false, error: missing };
  const v = SaveIn.safeParse(input);
  if (!v.success) return { ok: false, error: "Give it a name (up to 80 characters)." };
  const url = v.data.webhook_url || null;
  if (!v.data.id && !url) return { ok: false, error: "Paste the Clay table's webhook URL." };
  if (url && !isClayWebhookUrl(url)) return { ok: false, error: "That isn't a Clay webhook URL (https://api.clay.com/…)." };
  const { data, error } = await createAdminClient().rpc("clay_save_subroutine", {
    p_id: v.data.id ?? null,
    p_name: v.data.name,
    p_description: v.data.description || null,
    p_url: url,
    p_token: url ? v.data.auth_token || null : null,
    p_user: me.id,
    p_workspace: await workspaceId(),
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings");
  revalidatePath("/leads");
  return { ok: true, id: data as string };
}

export async function deleteClaySubroutine(input: { id: string }): Promise<Result> {
  const me = await requireUser();
  if (me.role !== "admin") return { ok: false, error: "Only admins can remove Clay subroutines." };
  const missing = notReady();
  if (missing) return { ok: false, error: missing };
  if (!z.uuid().safeParse(input.id).success) return { ok: false, error: "Invalid subroutine" };
  // only one of this workspace's subroutines
  const { data: own } = await (await createClient()).from("clay_subroutines").select("id").eq("id", input.id).maybeSingle();
  if (!own) return { ok: false, error: "That Clay subroutine doesn't exist." };
  const { error } = await createAdminClient().rpc("clay_delete_subroutine", { p_id: input.id });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings");
  revalidatePath("/leads");
  return { ok: true };
}

/** Sends leads to a Clay subroutine. Results come back through the run's callback. */
export async function runClaySubroutine(input: { subroutineId: string; leadIds: string[] }): Promise<{ ok: boolean; message: string; runId?: string }> {
  const me = await requireUser();
  const missing = notReady();
  if (missing) return { ok: false, message: missing };
  const v = z.object({ subroutineId: z.uuid(), leadIds: z.array(z.uuid()).min(1).max(MAX_CLAY_LEADS) }).safeParse(input);
  if (!v.success) return { ok: false, message: `Pick a subroutine and 1–${MAX_CLAY_LEADS} leads.` };
  try {
    const r = await runClay(createAdminClient(), await workspaceId(), v.data.subroutineId, v.data.leadIds, me.id);
    revalidatePath("/settings");
    if (!r.sent) return { ok: false, runId: r.runId, message: `Clay didn't take any leads${r.error ? `: ${r.error}` : ""}.` };
    return {
      ok: true,
      runId: r.runId,
      message: `Sent ${r.sent} to ${r.subroutine}${r.failed ? `, ${r.failed} failed (${r.error})` : ""}. Results appear on each lead as Clay finishes.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof ClayError ? e.message : "Couldn't send to Clay. Try again." };
  }
}
