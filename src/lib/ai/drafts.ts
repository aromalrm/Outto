import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { mergeLimits, type Limits } from "@/lib/limits";
import { stepContent, type Step } from "@/lib/campaigns/steps";
import type { Brief } from "@/lib/campaigns/brief";
import { getLinkedinProfileFull, listLinkedinPosts } from "@/lib/unipile";
import { publicIdFromUrl } from "@/lib/scheduler/pure";
import { buildDraftPrompt, checkDraft, isStale, toLeadPosts, toLeadProfile, type DraftContext, type LeadPost, type LeadProfile } from "./context";
import { DraftGenerationError, generateDraft } from "./claude";

type Db = ReturnType<typeof createAdminClient>;

type LeadRow = {
  id: string;
  full_name: string | null;
  first_name: string | null;
  title: string | null;
  location: string | null;
  linkedin_url: string | null;
  linkedin_provider_id: string | null;
  profile: LeadProfile | null;
  recent_posts: { fetched_at?: string; items?: LeadPost[] } | null;
  properties: Record<string, unknown> | null;
  company: { name: string | null; domain: string | null; industry: string | null; size: string | null; enrichment: Record<string, unknown> | null } | null;
};

const LEAD_COLS =
  "id, full_name, first_name, title, location, linkedin_url, linkedin_provider_id, profile, recent_posts, properties, company:companies(name, domain, industry, size, enrichment)";

/**
 * Fetches profile and posts through the lead's LinkedIn sender when stored context is older than two weeks.
 * Counts against the sender's daily profile-view cap; failures fall back to what is stored.
 */
async function refreshContext(db: Db, lead: LeadRow, senderId: string | null, now: Date) {
  if (!senderId || !isStale(lead.profile?.fetched_at, now)) return;
  const ident = lead.linkedin_provider_id ?? publicIdFromUrl(lead.linkedin_url);
  if (!ident) return;
  const { data: s } = await db.from("sender_accounts").select("id, channel, status, unipile_account_id, limits").eq("id", senderId).single();
  if (!s || s.channel !== "linkedin" || s.status !== "ok" || !s.unipile_account_id) return;
  const cap = mergeLimits("linkedin", s.limits as Limits | null).profile_view?.daily ?? 80;
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const { count } = await db.from("events").select("id", { count: "exact", head: true }).eq("sender_id", s.id).eq("type", "ai.context_fetch").gte("created_at", since);
  if ((count ?? 0) >= cap) return;

  try {
    const raw = await getLinkedinProfileFull(s.unipile_account_id, ident);
    const profile = toLeadProfile(raw, now);
    const providerId = (raw.provider_id as string | undefined) ?? lead.linkedin_provider_id;
    let posts: LeadPost[] = lead.recent_posts?.items ?? [];
    if (providerId) {
      posts = toLeadPosts((await listLinkedinPosts(s.unipile_account_id, providerId, 10).catch(() => ({ items: [] }))).items ?? []);
    }
    await db
      .from("leads")
      .update({
        profile,
        recent_posts: { fetched_at: now.toISOString(), items: posts },
        ...(providerId && !lead.linkedin_provider_id ? { linkedin_provider_id: providerId } : {}),
      })
      .eq("id", lead.id);
    await db.from("events").insert({ type: "ai.context_fetch", lead_id: lead.id, sender_id: s.id, payload: { posts: posts.length } });
    lead.profile = profile;
    lead.recent_posts = { fetched_at: now.toISOString(), items: posts };
  } catch {
    // keep going with stored context
  }
}

/** Everything a draft needs, loaded with the service role. */
export async function loadDraftContext(db: Db, draftId: string, now = new Date()) {
  const { data: d } = await db
    .from("drafts")
    .select("id, status, body, step_id, enrollment:enrollments(id, campaign_id, sender_id, email_sender_id, connected_at, lead_id)")
    .eq("id", draftId)
    .single();
  const e = d?.enrollment as unknown as { id: string; campaign_id: string; sender_id: string | null; email_sender_id: string | null; connected_at: string | null; lead_id: string } | null;
  if (!d || !e) throw new DraftGenerationError("Draft or enrollment not found", false);

  const [{ data: campaign }, { data: steps }, { data: leadRow }, { data: earlier }] = await Promise.all([
    db.from("campaigns").select("id, name, brief").eq("id", e.campaign_id).single(),
    db.from("campaign_steps").select("id, type, config, position").eq("campaign_id", e.campaign_id).order("position"),
    db.from("leads").select(LEAD_COLS).eq("id", e.lead_id).single(),
    db.from("drafts").select("subject, body, updated_at, step:campaign_steps(type)").eq("enrollment_id", e.id).eq("kind", "step").eq("status", "sent").order("updated_at"),
  ]);
  const seq = (steps ?? []) as unknown as Step[];
  const index = seq.findIndex((s) => s.id === d.step_id);
  const step = seq[index];
  const content = step ? stepContent(step) : null;
  if (!step || !content || !["invite", "message", "email"].includes(step.type)) throw new DraftGenerationError("Step not found or has no message", false);
  if (content.content.mode !== "ai") throw new DraftGenerationError("Step uses a template, not AI", false);
  const lead = leadRow as unknown as LeadRow | null;
  if (!lead) throw new DraftGenerationError("Lead not found", false);

  const senderId = step.type === "email" ? e.email_sender_id : e.sender_id;
  const { data: owner } = senderId
    ? await db.from("sender_accounts").select("owner:users!sender_accounts_owner_user_id_fkey(full_name)").eq("id", senderId).single()
    : { data: null };

  await refreshContext(db, lead, e.sender_id, now);

  const enrich = lead.company?.enrichment ?? {};
  const ctx: DraftContext = {
    stepType: step.type as DraftContext["stepType"],
    stepNumber: index + 1,
    stepCount: seq.length,
    instructions: content.content.prompt ?? "",
    brief: ((campaign?.brief ?? {}) as Brief) || {},
    campaignName: campaign?.name ?? "",
    sender: { name: (owner?.owner as unknown as { full_name: string | null } | null)?.full_name ?? null },
    lead: {
      full_name: lead.full_name,
      first_name: lead.first_name,
      title: lead.title,
      location: lead.location,
      headline: (lead.properties?.headline as string | undefined) ?? null,
    },
    company: lead.company
      ? {
          name: lead.company.name,
          domain: lead.company.domain,
          industry: lead.company.industry,
          size: lead.company.size,
          description: (enrich.short_description as string | undefined) ?? (enrich.description as string | undefined) ?? null,
        }
      : null,
    profile: lead.profile ?? (lead.properties?.headline ? { headline: lead.properties.headline as string } : null),
    posts: lead.recent_posts?.items ?? [],
    earlier: (earlier ?? []).map((m) => ({
      channel: (m.step as unknown as { type: string } | null)?.type === "email" ? "email" : "linkedin",
      subject: m.subject,
      body: m.body,
      sent_at: m.updated_at,
    })),
    connected: !!e.connected_at,
  };
  return { draft: d, ctx, step, leadId: lead.id };
}

/** Context for a builder preview: stored lead data only (no Unipile fetch), no earlier messages. */
export async function previewContext(
  db: Db,
  opts: { campaignId: string; leadId: string; stepType: DraftContext["stepType"]; instructions: string; stepNumber: number; stepCount: number; senderName: string | null },
): Promise<DraftContext> {
  const [{ data: campaign }, { data: leadRow }, { data: enr }] = await Promise.all([
    db.from("campaigns").select("name, brief").eq("id", opts.campaignId).single(),
    db.from("leads").select(LEAD_COLS).eq("id", opts.leadId).single(),
    db.from("enrollments").select("connected_at").eq("campaign_id", opts.campaignId).eq("lead_id", opts.leadId).maybeSingle(),
  ]);
  const lead = leadRow as unknown as LeadRow | null;
  if (!lead) throw new DraftGenerationError("Lead not found", false);
  const enrich = lead.company?.enrichment ?? {};
  return {
    stepType: opts.stepType,
    stepNumber: opts.stepNumber,
    stepCount: opts.stepCount,
    instructions: opts.instructions,
    brief: (campaign?.brief ?? {}) as Brief,
    campaignName: campaign?.name ?? "",
    sender: { name: opts.senderName },
    lead: { full_name: lead.full_name, first_name: lead.first_name, title: lead.title, location: lead.location },
    company: lead.company
      ? { name: lead.company.name, domain: lead.company.domain, industry: lead.company.industry, size: lead.company.size, description: (enrich.short_description as string | undefined) ?? null }
      : null,
    profile: lead.profile ?? (lead.properties?.headline ? { headline: lead.properties.headline as string } : null),
    posts: lead.recent_posts?.items ?? [],
    earlier: [],
    connected: opts.stepType === "message" || !!enr?.connected_at,
  };
}

/** Builds context, calls Claude (one retry for an over-long invite note) and returns the result. */
export async function writeDraft(ctx: DraftContext) {
  const prompt = buildDraftPrompt(ctx);
  let out = await generateDraft(prompt);
  let issues = checkDraft(ctx.stepType, out.body, out.subject);
  if (issues.some((i) => i.startsWith("Over"))) {
    out = await generateDraft(
      buildDraftPrompt({ ...ctx, feedback: { previous: out.body, instruction: `Too long: ${out.body.length} characters. Rewrite it under ${280} characters.` } }),
    );
    issues = checkDraft(ctx.stepType, out.body, out.subject);
  }
  return { ...out, subject: ctx.stepType === "email" ? out.subject : null, issues };
}

/**
 * Generates (or regenerates) one step draft in place.
 * Only touches drafts still in `fromStatus`, so a draft discarded meanwhile stays discarded.
 */
export async function generateStepDraft(draftId: string, opts: { instruction?: string; fromStatus?: "pending_generation" | "awaiting_review" } = {}) {
  const db = createAdminClient();
  const now = new Date();
  const { draft, ctx } = await loadDraftContext(db, draftId, now);
  if (opts.instruction) ctx.feedback = { instruction: opts.instruction, previous: draft.body ?? "" };
  const out = await writeDraft(ctx);
  const { data } = await db
    .from("drafts")
    .update({
      body: out.body,
      subject: out.subject,
      model: out.model,
      status: "awaiting_review",
      error: null,
      ai_context_snapshot: {
        mode: "ai",
        prompt: ctx.instructions,
        rationale: out.rationale,
        issues: out.issues,
        posts_used: ctx.posts.length,
        profile_fetched_at: ctx.profile?.fetched_at ?? null,
        instruction: opts.instruction ?? null,
        usage: out.usage,
        generated_at: now.toISOString(),
      },
    })
    .eq("id", draftId)
    .eq("status", opts.fromStatus ?? "pending_generation")
    .select("id")
    .maybeSingle();
  return { updated: !!data, ...out };
}
