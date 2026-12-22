import "server-only";
import { createClient } from "@/lib/supabase/server";
import { effectiveDaily, mergeLimits, type Action, type Limits } from "@/lib/limits";
import type { Period, StepRow } from "@/lib/analytics/rates";
import { TASK_ACTION } from "@/lib/scheduler/pure";

type Num = number | string | null;
const n = (v: Num) => Number(v ?? 0);

export type CampaignStats = {
  id: string;
  name: string;
  status: string;
  enrolled: number;
  contacted: number;
  invites: number;
  accepted: number;
  messages: number;
  emails: number;
  replied: number;
  interested: number;
  meetings: number;
};

export type SenderStats = {
  id: string;
  name: string;
  channel: "linkedin" | "email";
  owner: string | null;
  status: string;
  actions: { action: Action; today: number; cap: number; period: number }[];
  invites: number;
  accepted: number;
};

export async function loadAnalytics(days: Period, campaignId?: string) {
  const supabase = await createClient();
  const [activity, campaigns, usage, senders] = await Promise.all([
    supabase.rpc("analytics_activity", { p_days: days }),
    supabase.rpc("analytics_campaigns"),
    supabase.rpc("analytics_sender_usage", { p_days: days }),
    supabase
      .from("sender_accounts")
      .select("id, display_name, handle, channel, status, limits, warmup_started_at, owner:users!sender_accounts_owner_user_id_fkey(full_name)")
      .neq("status", "disconnected")
      .order("created_at"),
  ]);
  for (const r of [activity, campaigns, usage, senders]) if (r.error) throw new Error(r.error.message);

  const totals = Object.fromEntries(((activity.data ?? []) as { metric: string; n: Num }[]).map((r) => [r.metric, n(r.n)])) as Record<
    "sent" | "replies" | "interested" | "meetings",
    number
  >;

  const camps: CampaignStats[] = ((campaigns.data ?? []) as Record<string, Num>[]).map((c) => ({
    id: String(c.campaign_id),
    name: String(c.name),
    status: String(c.status),
    enrolled: n(c.enrolled),
    contacted: n(c.contacted),
    invites: n(c.invites),
    accepted: n(c.accepted),
    messages: n(c.messages),
    emails: n(c.emails),
    replied: n(c.replied),
    interested: n(c.interested),
    meetings: n(c.meetings),
  }));

  const use = (usage.data ?? []) as { sender_id: string; action: string; today: Num; period: Num; accepted: Num }[];
  const now = new Date();
  const sendersOut: SenderStats[] = (senders.data ?? []).map((s) => {
    const channel = s.channel as "linkedin" | "email";
    const limits = mergeLimits(channel, s.limits as Limits | null);
    const mine = use.filter((u) => u.sender_id === s.id);
    const actions = (Object.keys(limits) as Action[]).map((a) => {
      // tasks call a profile view "view_profile"; limits call it "profile_view"
      const u = mine.find((m) => m.action === TASK_ACTION[a]);
      return { action: a, today: n(u?.today ?? 0), cap: effectiveDaily(a, limits[a]!, s.warmup_started_at, now), period: n(u?.period ?? 0) };
    });
    const inv = mine.find((m) => m.action === "invite");
    const owner = (s.owner as unknown as { full_name: string | null } | null)?.full_name ?? null;
    return {
      id: s.id,
      name: s.display_name ?? s.handle ?? "Sender",
      channel,
      owner,
      status: s.status,
      actions,
      invites: n(inv?.period ?? 0),
      accepted: n(inv?.accepted ?? 0),
    };
  });

  const selected = camps.find((c) => c.id === campaignId) ?? camps.find((c) => c.enrolled > 0) ?? camps[0] ?? null;
  let steps: StepRow[] = [];
  if (selected) {
    const { data, error } = await supabase.rpc("analytics_steps", { p_campaign: selected.id });
    if (error) throw new Error(error.message);
    steps = ((data ?? []) as Record<string, Num>[]).map((r) => ({
      step_index: n(r.step_index),
      type: String(r.type),
      reached: n(r.reached),
      done: r.done === null ? null : n(r.done),
      here: n(r.here),
      replied_here: n(r.replied_here),
      dropped_here: n(r.dropped_here),
    }));
  }
  return { totals, campaigns: camps, senders: sendersOut, selected, steps };
}
