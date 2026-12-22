import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Step } from "@/lib/campaigns/steps";
import type { Brief } from "@/lib/campaigns/brief";

export type CampaignStatus = "draft" | "active" | "paused" | "archived";

export async function listCampaigns() {
  const supabase = await createClient();
  const [{ data: campaigns }, { data: enr }] = await Promise.all([
    supabase.from("campaigns").select("id, name, status, sender_ids, launched_at, created_at, owner:users(full_name)").neq("status", "archived").order("created_at", { ascending: false }),
    supabase.from("enrollments").select("campaign_id, status").limit(50000),
  ]);
  const stats = new Map<string, { total: number; live: number; completed: number; stopped: number }>();
  for (const e of enr ?? []) {
    const s = stats.get(e.campaign_id) ?? { total: 0, live: 0, completed: 0, stopped: 0 };
    s.total++;
    if (e.status === "active" || e.status === "waiting") s.live++;
    else if (e.status === "completed") s.completed++;
    else s.stopped++;
    stats.set(e.campaign_id, s);
  }
  return (campaigns ?? []).map((c) => ({
    id: c.id as string,
    name: c.name as string,
    status: c.status as CampaignStatus,
    senders: (c.sender_ids as string[]).length,
    owner: (c.owner as unknown as { full_name: string | null } | null)?.full_name ?? null,
    launched_at: c.launched_at as string | null,
    stats: stats.get(c.id) ?? { total: 0, live: 0, completed: 0, stopped: 0 },
  }));
}

export async function getCampaign(id: string) {
  const supabase = await createClient();
  const [{ data: c }, { data: steps }] = await Promise.all([
    supabase.from("campaigns").select("*").eq("id", id).maybeSingle(),
    supabase.from("campaign_steps").select("id, type, position, config").eq("campaign_id", id).order("position"),
  ]);
  if (!c) return null;
  return {
    id: c.id as string,
    name: c.name as string,
    status: c.status as CampaignStatus,
    brief: (c.brief ?? {}) as Brief,
    sender_ids: (c.sender_ids ?? []) as string[],
    settings: c.settings as { stop_on_reply: boolean; draft_ahead_hours: number },
    launched_at: c.launched_at as string | null,
    steps: (steps ?? []).map((s) => ({ id: s.id, type: s.type, config: s.config })) as Step[],
  };
}

export async function listSendersForPicker() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("sender_accounts")
    .select("id, channel, provider, display_name, handle, status, owner_user_id, owner:users!sender_accounts_owner_user_id_fkey(full_name, email)")
    .order("created_at");
  return (data ?? []).map((s) => ({
    id: s.id as string,
    channel: s.channel as "linkedin" | "email",
    provider: s.provider as string | null,
    name: (s.display_name ?? s.handle ?? "Account") as string,
    handle: s.handle as string | null,
    status: s.status as string,
    owner_user_id: s.owner_user_id as string,
    owner: ((s.owner as unknown as { full_name: string | null; email: string } | null)?.full_name ??
      (s.owner as unknown as { email: string } | null)?.email ??
      "Teammate") as string,
  }));
}
