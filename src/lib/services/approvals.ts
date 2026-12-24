import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/session";
import { VOICE_BUCKET } from "@/lib/voice/storage";
import { STEP_LABEL, stepContent, type Step, type StepType } from "@/lib/campaigns/steps";
import { hasInstructions } from "@/lib/campaigns/fill";
import type { LeadPost, LeadProfile } from "@/lib/ai/context";

export type QueueFilter = "review" | "writing" | "failed";

export type QueueItem = {
  id: string;
  status: string;
  subject: string | null;
  body: string;
  error: string | null;
  dueAt: string | null;
  mode: "ai" | "template" | "fill" | "fallback";
  /** Claude can write this step again (AI steps, and templates with [instructions]) */
  canRewrite: boolean;
  rationale: string | null;
  issues: string[];
  /** email reply in an existing thread: the subject is the thread's and can't be edited */
  threaded: boolean;
  stepType: StepType;
  /** voice notes: the sender records each one; only they can */
  voice: { senderUserId: string | null; senderName: string | null; mine: boolean; audioUrl: string | null; seconds: number | null } | null;
  stepLabel: string;
  stepNumber: number;
  stepCount: number;
  instructions: string | null;
  campaign: { id: string; name: string };
  lead: {
    id: string;
    name: string;
    title: string | null;
    location: string | null;
    email: string | null;
    linkedinUrl: string | null;
    headline: string | null;
    company: { name: string | null; domain: string | null; industry: string | null; size: string | null } | null;
    posts: LeadPost[];
    experience: LeadProfile["experience"];
  };
};

const STATUS: Record<QueueFilter, string[]> = {
  review: ["awaiting_review"],
  writing: ["pending_generation"],
  failed: ["failed"],
};

type Row = {
  id: string;
  status: string;
  subject: string | null;
  body: string;
  error: string | null;
  due_at: string | null;
  generation_attempts: number;
  ai_context_snapshot: { mode?: string; rationale?: string; issues?: string[]; prompt?: string; threaded?: boolean } | null;
  step: { id: string; type: StepType; config: Record<string, unknown>; position: number } | null;
  audio_path: string | null;
  audio_seconds: number | null;
  enrollment: {
    sender: { owner_user_id: string; owner: { full_name: string | null } | null } | null;
    campaign: { id: string; name: string } | null;
    lead: {
      id: string;
      full_name: string | null;
      title: string | null;
      location: string | null;
      email: string | null;
      linkedin_url: string | null;
      profile: LeadProfile | null;
      recent_posts: { items?: LeadPost[] } | null;
      properties: Record<string, unknown> | null;
      company: { name: string | null; domain: string | null; industry: string | null; size: string | null } | null;
    } | null;
  } | null;
};

export async function loadQueue(filter: QueueFilter, campaignId?: string) {
  const supabase = await createClient();
  let q = supabase
    .from("drafts")
    .select(
      "id, status, subject, body, error, due_at, generation_attempts, ai_context_snapshot, audio_path, audio_seconds, step:campaign_steps(id, type, config, position), enrollment:enrollments!inner(campaign_id, sender:sender_accounts!enrollments_sender_id_fkey(owner_user_id, owner:users!sender_accounts_owner_user_id_fkey(full_name)), campaign:campaigns(id, name), lead:leads(id, full_name, title, location, email, linkedin_url, profile, recent_posts, properties, company:companies(name, domain, industry, size)))",
    )
    .eq("kind", "step")
    .in("status", STATUS[filter])
    .order("due_at", { ascending: true, nullsFirst: false })
    .limit(100);
  // failed sends live on the campaign's Leads tab; here only drafts that never got written
  if (filter === "failed") q = q.gt("generation_attempts", 0).eq("body", "");
  if (campaignId) q = q.eq("enrollment.campaign_id", campaignId);
  const { data } = await q;
  const rows = (data ?? []) as unknown as Row[];

  const campaignIds = [...new Set(rows.map((r) => r.enrollment?.campaign?.id).filter((x): x is string => !!x))];
  const { data: stepRows } = campaignIds.length
    ? await supabase.from("campaign_steps").select("campaign_id").in("campaign_id", campaignIds)
    : { data: [] };
  const stepCount = new Map<string, number>();
  for (const s of stepRows ?? []) stepCount.set(s.campaign_id, (stepCount.get(s.campaign_id) ?? 0) + 1);

  // recordings are private: hand the browser short-lived links to play them
  const me = await requireUser();
  const paths = rows.map((r) => r.audio_path).filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data: urls } = await createAdminClient().storage.from(VOICE_BUCKET).createSignedUrls(paths, 3600);
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  }

  return rows
    .filter((r) => r.step && r.enrollment?.lead && r.enrollment.campaign)
    .map((r): QueueItem => {
      const lead = r.enrollment!.lead!;
      const step = r.step!;
      const content = stepContent({ id: step.id, type: step.type, config: step.config } as Step);
      return {
        id: r.id,
        status: r.status,
        subject: r.subject,
        body: r.body,
        error: r.error,
        dueAt: r.due_at,
        mode: (["template", "fill", "fallback"] as const).find((m) => m === r.ai_context_snapshot?.mode) ?? "ai",
        canRewrite: !!content && step.type !== "voice_note" && (content.content.mode === "ai" || hasInstructions(content.content.template)),
        rationale: r.ai_context_snapshot?.rationale ?? null,
        issues: r.ai_context_snapshot?.issues ?? [],
        threaded: !!r.ai_context_snapshot?.threaded,
        stepType: step.type,
        voice:
          step.type === "voice_note"
            ? {
                senderUserId: r.enrollment!.sender?.owner_user_id ?? null,
                senderName: r.enrollment!.sender?.owner?.full_name ?? null,
                mine: r.enrollment!.sender?.owner_user_id === me.id,
                audioUrl: r.audio_path ? (signed.get(r.audio_path) ?? null) : null,
                seconds: r.audio_seconds,
              }
            : null,
        stepLabel: STEP_LABEL[step.type],
        stepNumber: step.position + 1,
        stepCount: stepCount.get(r.enrollment!.campaign!.id) ?? step.position + 1,
        instructions: content?.content.mode === "ai" ? (content.content.prompt ?? null) : null,
        campaign: r.enrollment!.campaign!,
        lead: {
          id: lead.id,
          name: lead.full_name ?? "Unnamed",
          title: lead.title,
          location: lead.location,
          email: lead.email,
          linkedinUrl: lead.linkedin_url,
          headline: lead.profile?.headline ?? (lead.properties?.headline as string | undefined) ?? null,
          company: lead.company,
          posts: (lead.recent_posts?.items ?? []).slice(0, 3),
          experience: (lead.profile?.experience ?? []).slice(0, 3),
        },
      };
    });
}

export async function queueCounts(campaignId?: string) {
  const supabase = await createClient();
  const base = () => {
    const q = supabase
      .from("drafts")
      .select(campaignId ? "id, enrollment:enrollments!inner(campaign_id)" : "id", { count: "exact", head: true })
      .eq("kind", "step");
    return campaignId ? q.eq("enrollment.campaign_id", campaignId) : q;
  };
  const [review, writing, failed] = await Promise.all([
    base().eq("status", "awaiting_review"),
    base().eq("status", "pending_generation"),
    base().eq("status", "failed").gt("generation_attempts", 0).eq("body", ""),
  ]);
  return { review: review.count ?? 0, writing: writing.count ?? 0, failed: failed.count ?? 0 };
}

export async function queueCampaigns() {
  const supabase = await createClient();
  const { data } = await supabase.from("campaigns").select("id, name").in("status", ["active", "paused"]).order("name");
  return data ?? [];
}
