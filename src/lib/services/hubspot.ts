import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hubspotConfigured } from "@/lib/env";
import { parseHubspotSettings, type HubspotSettings } from "@/lib/crm/hubspot-settings";

export type HubspotPanel = {
  configured: boolean;
  enabled: boolean;
  settings: HubspotSettings;
  pending: number;
  synced7d: number;
  failed: number;
  lastError: string | null;
};

export async function loadHubspotPanel(): Promise<HubspotPanel> {
  const supabase = await createClient();
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [{ data: row }, pending, synced, failed, { data: last }] = await Promise.all([
    supabase.from("integrations").select("enabled, settings").eq("kind", "hubspot").maybeSingle(),
    supabase.from("hubspot_sync").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.from("hubspot_sync").select("id", { count: "exact", head: true }).eq("status", "done").gte("done_at", weekAgo),
    supabase.from("hubspot_sync").select("id", { count: "exact", head: true }).eq("status", "failed"),
    supabase.from("hubspot_sync").select("error").eq("status", "failed").order("done_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return {
    configured: hubspotConfigured,
    enabled: !!row?.enabled,
    settings: parseHubspotSettings(row?.settings),
    pending: pending.count ?? 0,
    synced7d: synced.count ?? 0,
    failed: failed.count ?? 0,
    lastError: last?.error ?? null,
  };
}
