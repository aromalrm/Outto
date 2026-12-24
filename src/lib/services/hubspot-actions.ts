"use server";

import { revalidatePath } from "next/cache";
import { requireUser, workspaceId } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { HubspotSettings } from "@/lib/crm/hubspot-settings";

type Result = { ok: true } | { ok: false; error: string };

/** Saves the HubSpot sync switch and options (admins only; integrations are written by the service role). */
export async function saveHubspotSettings(input: { enabled: boolean; settings: unknown }): Promise<Result> {
  const me = await requireUser();
  if (me.role !== "admin") return { ok: false, error: "Only admins can change HubSpot settings." };
  if (!env.supabaseServiceKey) return { ok: false, error: "Add SUPABASE_SECRET_KEY first." };
  const parsed = HubspotSettings.safeParse(input.settings);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid settings" };
  const { error } = await createAdminClient()
    .from("integrations")
    .upsert(
      { workspace_id: await workspaceId(), kind: "hubspot", enabled: !!input.enabled, settings: parsed.data, updated_by: me.id, updated_at: new Date().toISOString() },
      { onConflict: "workspace_id,kind" },
    );
  if (error) {
    // one HubSpot token per deployment, so only one workspace can sync to it
    if (error.code === "23505") return { ok: false, error: "HubSpot sync is already on in another workspace. Turn it off there first." };
    return { ok: false, error: error.message };
  }
  revalidatePath("/settings");
  return { ok: true };
}

/** Puts failed HubSpot syncs back in the queue. */
export async function retryHubspotFailures(): Promise<Result & { count?: number }> {
  const me = await requireUser();
  if (me.role !== "admin") return { ok: false, error: "Only admins can retry." };
  if (!env.supabaseServiceKey) return { ok: false, error: "Add SUPABASE_SECRET_KEY first." };
  const { data, error } = await createAdminClient()
    .from("hubspot_sync")
    .update({ status: "pending", attempts: 0, next_attempt_at: new Date().toISOString(), leased_at: null, done_at: null })
    .eq("status", "failed")
    .eq("workspace_id", await workspaceId())
    .select("id");
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings");
  return { ok: true, count: data?.length ?? 0 };
}
