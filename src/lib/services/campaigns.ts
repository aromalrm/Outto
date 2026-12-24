import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Step } from "@/lib/campaigns/steps";
import type { Brief } from "@/lib/campaigns/brief";

export type CampaignStatus = "draft" | "active" | "paused" | "archived";

export async function listCampaigns() {
  const supabase = await createClient();
  const [{ data: campaigns }, { data: enr }] = await Promise.all([
    supabase.from("campaigns").select("id, name, status, sender_ids, launched_at, created_at, owner:users(full_name)").neq("status", "archived").order("created_at", { ascending: false }),
    supabase.rpc("enrollment_counts", {}),
  ]);
  const stats = new Map<string, { total: number; live: number; completed: number; stopped: number }>();
  for (const e of (enr ?? []) as { campaign_id: string; status: string; n: number }[]) {
    const s = stats.get(e.campaign_id) ?? { total: 0, live: 0, completed: 0, stopped: 0 };
    const n = Number(e.n);
    s.total += n;
    if (e.status === "active" || e.status === "waiting") s.live += n;
    else if (e.status === "completed") s.completed += n;
    else s.stopped += n;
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

export type EnrollmentRow = {
  id: string;
  status: string;
  current_step: number;
  next_run_at: string | null;
  stop_reason: string | null;
  step_entered_at: string;
  lead: { id: string; full_name: string | null; title: string | null; company: { name: string | null } | null } | null;
  sender_id: string | null;
  email_sender_id: string | null;
};

export async function listEnrollments(campaignId: string, opts: { status?: string; page?: number }) {
  const supabase = await createClient();
  const page = Math.max(1, opts.page ?? 1);
  const size = 100;
  let q = supabase
    .from("enrollments")
    .select("id, status, current_step, next_run_at, stop_reason, step_entered_at, sender_id, email_sender_id, lead:leads(id, full_name, title, company:companies(name))", { count: "exact" })
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: false })
    .range((page - 1) * size, page * size - 1);
  if (opts.status === "live") q = q.in("status", ["active", "waiting"]);
  else if (opts.status) q = q.eq("status", opts.status);
  const [{ data, count }, { data: all }] = await Promise.all([
    q,
    supabase.rpc("enrollment_counts", { p_campaign: campaignId }),
  ]);
  const counts = { total: 0, live: 0, completed: 0, stopped: 0, failed: 0 };
  for (const e of (all ?? []) as { status: string; n: number }[]) {
    const n = Number(e.n);
    counts.total += n;
    if (e.status === "active" || e.status === "waiting") counts.live += n;
    else if (e.status === "completed") counts.completed += n;
    else if (e.status === "failed") counts.failed += n;
    else counts.stopped += n;
  }
  return { rows: (data ?? []) as unknown as EnrollmentRow[], total: count ?? 0, page, pages: Math.max(1, Math.ceil((count ?? 0) / size)), counts };
}
