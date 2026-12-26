import "server-only";
import { createClient } from "@/lib/supabase/server";
import { effectiveDaily, mergeLimits, type Action, type Limits } from "@/lib/limits";
import { worstStep, type Period, type StepRow } from "@/lib/analytics/rates";
import { EMPTY_FUNNEL, senderHealth, whatToFix, type Funnel, type Health } from "@/lib/analytics/insights";
import { STEP_LABEL, type StepType } from "@/lib/campaigns/steps";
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
  /** people first contacted in the period, and how far they got */
  funnel: Funnel;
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
  /** people first contacted in the period, and how far they got */
  funnel: Funnel;
  health: Health;
  failed: number;
  waitingReview: number;
  staleReview: number;
};

const funnelOf = (r: Record<string, Num> | undefined): Funnel =>
  r
    ? {
        contacted: n(r.contacted),
        invited: n(r.invited),
        accepted: n(r.accepted),
        replied: n(r.replied),
        interested: n(r.interested),
        booked: n(r.booked),
        settledInvited: n(r.settled_invited),
        settledAccepted: n(r.settled_accepted),
      }
    : { ...EMPTY_FUNNEL };

export async function loadAnalytics(days: Period, campaignId?: string) {
  const supabase = await createClient();
  const [activity, campaigns, usage, senders, cohort, health] = await Promise.all([
    supabase.rpc("analytics_activity", { p_days: days }),
    supabase.rpc("analytics_campaigns"),
    supabase.rpc("analytics_sender_usage", { p_days: days }),
    supabase
      .from("sender_accounts")
      .select(
        "id, display_name, handle, channel, status, status_detail, invite_paused_until, limits, warmup_started_at, owner:users!sender_accounts_owner_user_id_fkey(full_name)",
      )
      .neq("status", "disconnected")
      .order("created_at"),
    supabase.rpc("analytics_cohort", { p_days: days }),
    supabase.rpc("analytics_sender_health", { p_days: days }),
  ]);
  for (const r of [activity, campaigns, usage, senders, cohort, health]) if (r.error) throw new Error(r.error.message);
  const groups = (cohort.data ?? []) as (Record<string, Num> & { kind: string; key: string | null })[];
  const cohortOf = (kind: string, key: string | null) => funnelOf(groups.find((g) => g.kind === kind && (key === null || g.key === key)));
  const healthRows = (health.data ?? []) as { sender_id: string; done: Num; failed: Num; last_error: string | null; waiting_review: Num; stale_review: Num }[];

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
    funnel: cohortOf("campaign", String(c.campaign_id)),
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
    const funnel = cohortOf("sender", s.id);
    const h = healthRows.find((r) => r.sender_id === s.id);
    return {
      id: s.id,
      name: s.display_name ?? s.handle ?? "Sender",
      channel,
      owner,
      status: s.status,
      actions,
      invites: n(inv?.period ?? 0),
      accepted: n(inv?.accepted ?? 0),
      funnel,
      failed: n(h?.failed ?? 0),
      waitingReview: n(h?.waiting_review ?? 0),
      health: senderHealth(
        {
          channel,
          status: s.status,
          statusDetail: s.status_detail,
          invitePausedUntil: s.invite_paused_until,
          warmupStartedAt: s.warmup_started_at,
          invited: funnel.settledInvited,
          accepted: funnel.settledAccepted,
          done: n(h?.done ?? 0),
          failed: n(h?.failed ?? 0),
          lastError: h?.last_error ?? null,
        },
        now,
      ),
      staleReview: n(h?.stale_review ?? 0),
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
  const total = cohortOf("total", null);
  const worst = selected ? worstStep(steps) : null;
  const fixes = whatToFix({
    days,
    sent: totals.sent ?? 0,
    total,
    campaigns: camps.map((c) => ({ id: c.id, name: c.name, status: c.status, funnel: c.funnel })),
    senders: sendersOut.map((s) => ({ id: s.id, name: s.name, health: s.health, staleReview: s.staleReview })),
    worstStep:
      selected && worst
        ? {
            campaignId: selected.id,
            campaignName: selected.name,
            step: worst.step_index + 1,
            label: STEP_LABEL[worst.type as StepType] ?? worst.type,
            dropped: worst.dropped_here,
            reached: worst.reached,
          }
        : null,
  });
  return { totals, funnel: total, campaigns: camps, senders: sendersOut, selected, steps, fixes };
}
