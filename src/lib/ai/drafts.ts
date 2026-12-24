import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import type { Limits } from "@/lib/limits";
import { StepConfig, isContentStep, stepContent, type Step } from "@/lib/campaigns/steps";
import type { Brief } from "@/lib/campaigns/brief";
import { leadVars, renderTemplate } from "@/lib/campaigns/template";
import { fillMatches, hasInstructions } from "@/lib/campaigns/fill";
import { DEFAULT_WINDOW, inWindow, nextSlot, periodStarts, type SendingWindow } from "@/lib/campaigns/window";
import { getLinkedinProfileFull, listLinkedinPosts } from "@/lib/unipile";
import { capsFor, publicIdFromUrl, replySubject } from "@/lib/scheduler/pure";
import { threadSubject } from "@/lib/scheduler/thread";
import { buildDraftPrompt, checkDraft, isStale, toLeadPosts, toLeadProfile, type DraftContext, type LeadPost, type LeadProfile } from "./context";
import { DraftGenerationError, generateDraft } from "./claude";

type Db = ReturnType<typeof createAdminClient>;

/** Thrown when the draft should wait for a fresh profile: the worker re-queues it for `until` without using a try. */
export class DraftDeferred extends Error {
  constructor(public until: Date, reason: string) {
    super(reason);
  }
}

type LeadRow = {
  id: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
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
  "id, full_name, first_name, last_name, title, location, linkedin_url, linkedin_provider_id, profile, recent_posts, properties, company:companies(name, domain, industry, size, enrichment)";

const FETCH_TIMEOUT_MS = 15_000;

type Refresh = { state: "fresh" | "fetched" | "unavailable" } | { state: "blocked"; until: Date; reason: string };

/**
 * Fetches profile and posts through the lead's LinkedIn sender when stored context is older than two weeks.
 * A fetch is a profile view on LinkedIn, so it follows the same rules as a scheduled profile view:
 * inside the sender's sending window, after the minimum gap, and within the daily profile-view cap
 * (with warm-up). Each fetch is recorded as a done view_profile task, so the scheduler counts it too.
 */
async function refreshContext(db: Db, lead: LeadRow, senderId: string | null, now: Date): Promise<Refresh> {
  if (!isStale(lead.profile?.fetched_at, now)) return { state: "fresh" };
  const ident = lead.linkedin_provider_id ?? publicIdFromUrl(lead.linkedin_url);
  if (!senderId || !ident) return { state: "unavailable" };
  const { data: s } = await db
    .from("sender_accounts")
    .select("id, channel, status, unipile_account_id, limits, warmup_started_at, timezone, sending_window, min_gap_seconds")
    .eq("id", senderId)
    .single();
  if (!s || s.channel !== "linkedin" || s.status !== "ok" || !s.unipile_account_id) return { state: "unavailable" };

  const tz = s.timezone || "UTC";
  const window = (s.sending_window as SendingWindow | null) ?? DEFAULT_WINDOW;
  if (!inWindow(now, window, tz)) return { state: "blocked", until: nextSlot(now, window, tz), reason: "outside the sending window" };

  const { day } = periodStarts(now, tz);
  const cap = capsFor("linkedin", s.limits as Limits | null, s.warmup_started_at, now).view_profile?.daily ?? 0;
  const [{ count }, { data: last }] = await Promise.all([
    db.from("tasks").select("id", { count: "exact", head: true }).eq("sender_id", s.id).eq("action", "view_profile").in("status", ["done", "claimed"]).gte("done_at", day.toISOString()),
    db.from("tasks").select("done_at").eq("sender_id", s.id).in("status", ["done", "claimed"]).order("done_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
  ]);
  if ((count ?? 0) >= cap) {
    const tomorrow = new Date(day.getTime() + 26 * 3_600_000); // past the next local midnight, DST included
    return { state: "blocked", until: nextSlot(tomorrow, window, tz), reason: "daily profile-view limit reached" };
  }
  const gapEnds = last?.done_at ? new Date(last.done_at).getTime() + (s.min_gap_seconds ?? 45) * 1000 : 0;
  if (gapEnds > now.getTime()) return { state: "blocked", until: new Date(gapEnds), reason: "waiting for the gap between actions" };

  // record first: one fetch per lead per sender day, counted by the scheduler's caps and gap
  const { error: dup } = await db.from("tasks").insert({
    sender_id: s.id,
    action: "view_profile",
    payload: { kind: "ai_context", lead_id: lead.id },
    idempotency_key: `ctx:${lead.id}:${day.toISOString().slice(0, 10)}`,
    run_at: now.toISOString(),
    status: "done",
    done_at: now.toISOString(),
  });
  if (dup) return { state: "unavailable" };

  let raw: Record<string, unknown>;
  try {
    raw = await getLinkedinProfileFull(s.unipile_account_id, ident, AbortSignal.timeout(FETCH_TIMEOUT_MS));
  } catch {
    return { state: "unavailable" };
  }
  const profile = toLeadProfile(raw, now);
  const providerId = (raw.provider_id as string | undefined) ?? lead.linkedin_provider_id;
  const update: Record<string, unknown> = { profile };
  if (providerId && !lead.linkedin_provider_id) update.linkedin_provider_id = providerId;
  if (providerId) {
    try {
      const res = await listLinkedinPosts(s.unipile_account_id, providerId, 10, AbortSignal.timeout(FETCH_TIMEOUT_MS));
      const posts = toLeadPosts(res.items ?? []);
      update.recent_posts = { fetched_at: now.toISOString(), items: posts };
    } catch {
      // keep the posts we already have; they'll be refetched next time
    }
  }
  await db.from("leads").update(update).eq("id", lead.id);
  await db.from("events").insert({ type: "ai.context_fetch", lead_id: lead.id, sender_id: s.id, payload: { posts: "recent_posts" in update } });
  lead.profile = profile;
  if (update.recent_posts) lead.recent_posts = update.recent_posts as LeadRow["recent_posts"];
  return { state: "fetched" };
}

function companyOf(lead: LeadRow): DraftContext["company"] {
  if (!lead.company) return null;
  const enrich = lead.company.enrichment ?? {};
  return {
    name: lead.company.name,
    domain: lead.company.domain,
    industry: lead.company.industry,
    size: lead.company.size,
    description: (enrich.short_description as string | undefined) ?? (enrich.description as string | undefined) ?? null,
  };
}

const profileOf = (lead: LeadRow): LeadProfile | null => lead.profile ?? (lead.properties?.headline ? { headline: lead.properties.headline as string } : null);

/**
 * Everything a draft needs, loaded with the service role.
 * With `deferIfStale`, a draft that is not due soon waits for its profile fetch instead of going out on old context.
 */
export async function loadDraftContext(db: Db, draftId: string, opts: { now?: Date; deferIfStale?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const { data: d } = await db
    .from("drafts")
    .select("id, status, body, due_at, step_id, enrollment:enrollments(id, campaign_id, sender_id, email_sender_id, connected_at, lead_id)")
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
  if (!step || !content || !isContentStep(step.type)) throw new DraftGenerationError("Step not found or has no message", false);
  const filling = content.content.mode === "template" && hasInstructions(content.content.template);
  if (content.content.mode !== "ai" && !filling) throw new DraftGenerationError("Step uses a template, not AI", false);
  const lead = leadRow as unknown as LeadRow | null;
  if (!lead) throw new DraftGenerationError("Lead not found", false);

  const senderId = step.type === "email" ? e.email_sender_id : e.sender_id;
  const { data: owner } = senderId
    ? await db.from("sender_accounts").select("owner:users!sender_accounts_owner_user_id_fkey(full_name)").eq("id", senderId).single()
    : { data: null };
  const senderName = (owner?.owner as unknown as { full_name: string | null } | null)?.full_name ?? null;

  let fill: string | null = null;
  if (filling) {
    const r = renderTemplate(content.content.template, leadVars(lead, { full_name: senderName }));
    if (r.missing.length) throw new DraftGenerationError(`No value for ${r.missing.map((m) => `{{${m}}}`).join(", ")}`, false);
    fill = r.text;
  }

  const refresh = await refreshContext(db, lead, e.sender_id, now);
  if (refresh.state === "blocked" && opts.deferIfStale) {
    // only wait if the fetch can still happen comfortably before the step is due
    const dueAt = d.due_at ? new Date(d.due_at).getTime() : now.getTime();
    if (refresh.until.getTime() < dueAt - 3_600_000) throw new DraftDeferred(refresh.until, refresh.reason);
  }

  // email subject: the thread's subject when replying in it, else the step's subject if set, else Claude's
  let subjectFixed: string | null = null;
  let threaded = false;
  if (step.type === "email") {
    const cfg = StepConfig.email.parse(step.config);
    const root = cfg.new_thread ? null : await threadSubject(db, e.id);
    if (root) {
      subjectFixed = replySubject(root);
      threaded = true;
    } else if (cfg.subject.trim()) {
      const r = renderTemplate(cfg.subject, leadVars(lead, { full_name: senderName }));
      if (!r.missing.length && r.text.trim()) subjectFixed = r.text.trim();
    }
  } else if (step.type === "inmail") {
    const cfg = StepConfig.inmail.parse(step.config);
    if (cfg.subject.trim()) {
      const r = renderTemplate(cfg.subject, leadVars(lead, { full_name: senderName }));
      if (!r.missing.length && r.text.trim()) subjectFixed = r.text.trim();
    }
  }

  const ctx: DraftContext = {
    stepType: step.type as DraftContext["stepType"],
    stepNumber: index + 1,
    stepCount: seq.length,
    instructions: filling ? "" : (content.content.prompt ?? ""),
    fill,
    brief: (campaign?.brief ?? {}) as Brief,
    campaignName: campaign?.name ?? "",
    sender: { name: senderName },
    lead: {
      full_name: lead.full_name,
      first_name: lead.first_name,
      title: lead.title,
      location: lead.location,
      headline: (lead.properties?.headline as string | undefined) ?? null,
    },
    company: companyOf(lead),
    profile: profileOf(lead),
    posts: lead.recent_posts?.items ?? [],
    earlier: (earlier ?? []).map((m) => ({
      channel: (m.step as unknown as { type: string } | null)?.type === "email" ? "email" : "linkedin",
      subject: m.subject,
      body: m.body,
      sent_at: m.updated_at,
    })),
    connected: !!e.connected_at,
    subjectFixed,
    threaded,
  };
  return { draft: d, ctx, step, leadId: lead.id, contextState: refresh.state };
}

/** Context for a builder preview: stored lead data only (no Unipile fetch), no earlier messages. */
export async function previewContext(
  db: Db,
  opts: {
    campaignId: string;
    leadId: string;
    stepType: DraftContext["stepType"];
    instructions: string;
    stepNumber: number;
    stepCount: number;
    senderName: string | null;
    subject?: string;
    /** a template with [instructions] to fill instead of writing from `instructions` */
    template?: string;
  },
): Promise<DraftContext> {
  const [{ data: campaign }, { data: leadRow }, { data: enr }] = await Promise.all([
    db.from("campaigns").select("name, brief").eq("id", opts.campaignId).single(),
    db.from("leads").select(LEAD_COLS).eq("id", opts.leadId).single(),
    db.from("enrollments").select("connected_at").eq("campaign_id", opts.campaignId).eq("lead_id", opts.leadId).maybeSingle(),
  ]);
  const lead = leadRow as unknown as LeadRow | null;
  if (!lead) throw new DraftGenerationError("Lead not found", false);
  const vars = leadVars(lead, { full_name: opts.senderName });
  const fill = opts.template ? renderTemplate(opts.template, vars) : null;
  if (fill?.missing.length) throw new DraftGenerationError(`This lead has no value for ${fill.missing.map((m) => `{{${m}}}`).join(", ")}; they would get the fallback copy`, false);
  const subj = (opts.stepType === "email" || opts.stepType === "inmail") && opts.subject?.trim() ? renderTemplate(opts.subject, leadVars(lead, { full_name: opts.senderName })) : null;
  return {
    subjectFixed: subj && !subj.missing.length && subj.text.trim() ? subj.text.trim() : null,
    fill: fill?.text ?? null,
    stepType: opts.stepType,
    stepNumber: opts.stepNumber,
    stepCount: opts.stepCount,
    instructions: opts.instructions,
    brief: (campaign?.brief ?? {}) as Brief,
    campaignName: campaign?.name ?? "",
    sender: { name: opts.senderName },
    lead: { full_name: lead.full_name, first_name: lead.first_name, title: lead.title, location: lead.location },
    company: companyOf(lead),
    profile: profileOf(lead),
    posts: lead.recent_posts?.items ?? [],
    earlier: [],
    connected: opts.stepType === "message" || !!enr?.connected_at,
  };
}

/** Calls Claude for the context, with one retry for an over-long invite note that keeps any reviewer instruction. */
export async function writeDraft(ctx: DraftContext) {
  let out = await generateDraft(buildDraftPrompt(ctx));
  const subjectOf = (o: { subject: string | null }) => (ctx.stepType !== "email" && ctx.stepType !== "inmail" ? null : (ctx.subjectFixed ?? o.subject));
  let issues = checkDraft(ctx.stepType, out.body, subjectOf(out));
  if (ctx.fill && !fillMatches(ctx.fill, out.body)) {
    const kept = "Keep the template's own words exactly as written. Change only the [bracketed instructions], and fill every one.";
    out = await generateDraft(
      buildDraftPrompt({ ...ctx, feedback: { previous: out.body, instruction: ctx.feedback?.instruction ? `${ctx.feedback.instruction}\n${kept}` : kept } }),
    );
    if (!fillMatches(ctx.fill, out.body)) throw new DraftGenerationError("Claude changed the template's fixed wording", false);
    issues = checkDraft(ctx.stepType, out.body, subjectOf(out));
  }
  // a fill keeps the person's own wording, so a long result goes to review rather than being rewritten
  if (!ctx.fill && issues.some((i) => i.startsWith("Over"))) {
    const tooLong = `Too long: ${out.body.length} characters. Keep it under 280 characters.`;
    out = await generateDraft(
      buildDraftPrompt({
        ...ctx,
        feedback: { previous: out.body, instruction: ctx.feedback?.instruction ? `${ctx.feedback.instruction}\n${tooLong}` : tooLong },
      }),
    );
    issues = checkDraft(ctx.stepType, out.body, subjectOf(out));
  }
  return { ...out, subject: subjectOf(out), issues };
}

/**
 * Generates (or regenerates) one step draft in place.
 * Only touches drafts still in `fromStatus`, so a draft discarded or approved meanwhile is left alone.
 */
export async function generateStepDraft(
  draftId: string,
  opts: { instruction?: string; fromStatus?: "pending_generation" | "awaiting_review"; deferIfStale?: boolean } = {},
) {
  const db = createAdminClient();
  const now = new Date();
  const { draft, ctx, contextState } = await loadDraftContext(db, draftId, { now, deferIfStale: opts.deferIfStale });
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
        mode: ctx.fill ? "fill" : "ai",
        prompt: ctx.instructions,
        rationale: out.rationale,
        issues: out.issues,
        threaded: ctx.threaded ?? false,
        subject_fixed: !!ctx.subjectFixed,
        posts_used: ctx.posts.length,
        profile_fetched_at: ctx.profile?.fetched_at ?? null,
        context: contextState,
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

/**
 * When Claude can't write a draft, puts the step's fallback copy up for review instead, so the lead
 * still gets a message. Returns false when the step has no usable fallback (the draft then fails as before).
 */
export async function useFallback(db: Db, draftId: string, reason: string) {
  const { data: d } = await db
    .from("drafts")
    .select("id, status, step_id, enrollment:enrollments(id, campaign_id, sender_id, email_sender_id, lead_id)")
    .eq("id", draftId)
    .single();
  const e = d?.enrollment as unknown as { id: string; campaign_id: string; sender_id: string | null; email_sender_id: string | null; lead_id: string } | null;
  if (!d || !e) return false;
  const [{ data: stepRow }, { data: leadRow }] = await Promise.all([
    db.from("campaign_steps").select("id, type, config").eq("id", d.step_id).single(),
    db.from("leads").select(LEAD_COLS).eq("id", e.lead_id).single(),
  ]);
  const step = stepRow as unknown as Step | null;
  const lead = leadRow as unknown as LeadRow | null;
  const content = step ? stepContent(step) : null;
  const fallback = content?.content.fallback?.trim();
  if (!step || !lead || !fallback) return false;

  const senderId = step.type === "email" ? e.email_sender_id : e.sender_id;
  const { data: owner } = senderId
    ? await db.from("sender_accounts").select("owner:users!sender_accounts_owner_user_id_fkey(full_name)").eq("id", senderId).single()
    : { data: null };
  const vars = leadVars(lead, { full_name: (owner?.owner as unknown as { full_name: string | null } | null)?.full_name ?? null });
  const body = renderTemplate(fallback, vars);
  if (body.missing.length) return false;

  // the subject a template draft would get: the thread's when replying in it, else the step's
  let subject: string | null = null;
  let threaded = false;
  if (step.type === "email" || step.type === "inmail") {
    const root = step.type === "email" && !StepConfig.email.parse(step.config).new_thread ? await threadSubject(db, e.id) : null;
    if (root) {
      subject = replySubject(root);
      threaded = true;
    } else if (content?.subject?.trim()) {
      const r = renderTemplate(content.subject, vars);
      subject = r.missing.length ? null : r.text.trim() || null;
    }
  }
  const { data } = await db
    .from("drafts")
    .update({
      body: body.text,
      subject,
      status: "awaiting_review",
      error: null,
      generating_at: null,
      ai_context_snapshot: { mode: "fallback", reason, rationale: `Fallback copy: ${reason}`, threaded, vars, issues: checkDraft(step.type, body.text, subject) },
    })
    .eq("id", draftId)
    .in("status", ["pending_generation", "failed"])
    .select("id")
    .maybeSingle();
  return !!data;
}
