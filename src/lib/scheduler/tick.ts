import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { settle, type Facts } from "@/lib/campaigns/engine";
import { StepConfig, isDraftStep, stepContent, type Step } from "@/lib/campaigns/steps";
import { leadVars, renderTemplate } from "@/lib/campaigns/template";
import { DEFAULT_WINDOW, inWindow, periodStarts, type SendingWindow } from "@/lib/campaigns/window";
import {
  UnipileError,
  commentOnPost,
  definitelyNotSent,
  getLinkedinProfile,
  isLinkedinLimitError,
  listChatMessages,
  listLinkedinPosts,
  listLinkedinRelations,
  reactToPost,
  sendEmail,
  sendLinkedinInMail,
  sendLinkedinInvite,
  sendLinkedinMessage,
  sendLinkedinVoice,
  type UnipilePost,
} from "@/lib/unipile";
import { toVoiceFile } from "@/lib/voice/audio";
import { hasInstructions } from "@/lib/campaigns/fill";
import { VOICE_BUCKET } from "@/lib/voice/storage";
import { MAX_ATTEMPTS, capsFor, latestOwnPost, postForComment, publicIdFromUrl, randomGap, replySubject, retryDelayMinutes, textToHtml } from "./pure";
import { threadSubject } from "./thread";
import { recordSent } from "@/lib/inbox/ingest";
import { emailChatKey } from "@/lib/inbox/parse";
import type { Limits } from "@/lib/limits";

type Db = ReturnType<typeof createAdminClient>;

export type TickReport = {
  connections: number;
  advanced: number;
  completed: number;
  drafts: number;
  tasksQueued: number;
  approvedQueued: number;
  executed: number;
  failed: number;
  errors: string[];
};

type Enrollment = {
  id: string;
  campaign_id: string;
  lead_id: string;
  sender_id: string | null;
  email_sender_id: string | null;
  current_step: number;
  step_entered_at: string;
  connected_at: string | null;
  email_thread_id: string | null;
  status: string;
};

type Lead = {
  id: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  location: string | null;
  email: string | null;
  linkedin_url: string | null;
  linkedin_provider_id: string | null;
  profile: Record<string, unknown> | null;
  properties: Record<string, unknown> | null;
  tags: string[] | null;
  recent_posts: { items?: { url?: string | null }[] } | null;
  company: { name: string | null } | null;
};

const LEAD_COLS =
  "id, full_name, first_name, last_name, title, location, email, linkedin_url, linkedin_provider_id, profile, properties, tags, recent_posts, company:companies(name)";

/** Actions that are harmless to repeat if a send was interrupted: LinkedIn refuses a second invite, a second like changes nothing. */
const RETRY_SAFE = new Set(["invite", "like_post", "view_profile"]);
/** How long invites stay paused after LinkedIn's weekly invitation limit; it resets on a rolling window. */
const INVITE_PAUSE_MS = 72 * 3_600_000;

/** Lead columns and custom properties a "field" condition can read. Custom properties don't override columns. */
export function leadFields(lead: Lead) {
  return {
    ...(lead.properties ?? {}),
    title: lead.title,
    location: lead.location,
    email: lead.email,
    company: lead.company?.name ?? null,
    tags: lead.tags ?? [],
  } as Record<string, unknown>;
}

/** Read receipt on the last LinkedIn message the sender sent this lead; null when there is none or it can't be read. */
async function openedLastMessage(db: Db, senderId: string, leadId: string) {
  const { data: conv } = await db
    .from("conversations")
    .select("unipile_chat_id")
    .eq("sender_id", senderId)
    .eq("lead_id", leadId)
    .eq("channel", "linkedin")
    .not("unipile_chat_id", "is", null)
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!conv?.unipile_chat_id) return null;
  const { items } = await listChatMessages(conv.unipile_chat_id, { limit: 20 });
  const ours = items
    .filter((m) => (m.is_sender === true || m.is_sender === 1) && !m.is_event)
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
  if (!ours || ours.seen === undefined) return null;
  return ours.seen === true || ours.seen === 1;
}
const isDup = (e: { code?: string } | null) => e?.code === "23505";

async function stepsFor(db: Db, campaignIds: string[]) {
  const map = new Map<string, Step[]>();
  if (!campaignIds.length) return map;
  const { data } = await db.from("campaign_steps").select("id, campaign_id, type, config, position").in("campaign_id", campaignIds).order("position");
  for (const s of data ?? []) {
    const list = map.get(s.campaign_id) ?? [];
    list.push({ id: s.id, type: s.type, config: s.config } as Step);
    map.set(s.campaign_id, list);
  }
  return map;
}

async function senderOwners(db: Db, ids: string[]) {
  const map = new Map<string, { full_name: string | null }>();
  if (!ids.length) return map;
  const { data } = await db.from("sender_accounts").select("id, owner:users!sender_accounts_owner_user_id_fkey(full_name)").in("id", ids);
  for (const s of data ?? []) map.set(s.id, { full_name: (s.owner as unknown as { full_name: string | null } | null)?.full_name ?? null });
  return map;
}

// ---------------------------------------------------------------- 1. connections

/** Marks enrollments connected when the lead shows up in the sender's recent connections (hourly per sender). */
async function syncConnections(db: Db, now: Date, report: TickReport) {
  const hourAgo = new Date(now.getTime() - 55 * 60_000).toISOString();
  const { data: senders } = await db
    .from("sender_accounts")
    .select("id, unipile_account_id, last_synced_at")
    .eq("channel", "linkedin")
    .eq("status", "ok")
    .not("unipile_account_id", "is", null)
    .or(`last_synced_at.is.null,last_synced_at.lt.${hourAgo}`)
    .limit(20);

  for (const s of senders ?? []) {
    const { data: waiting } = await db
      .from("enrollments")
      .select("id, status, campaign_id, lead_id, lead:leads(linkedin_provider_id, linkedin_url)")
      .eq("sender_id", s.id)
      .in("status", ["active", "waiting"])
      .is("connected_at", null)
      .limit(1000);
    await db.from("sender_accounts").update({ last_synced_at: now.toISOString() }).eq("id", s.id);
    if (!waiting?.length) continue;
    try {
      // newest connections first; read more pages while there are many invites waiting
      const items: Awaited<ReturnType<typeof listLinkedinRelations>>["items"] = [];
      let cursor: string | null | undefined;
      const pages = waiting.length > 100 ? 5 : 2;
      for (let page = 0; page < pages; page++) {
        const rel = await listLinkedinRelations(s.unipile_account_id!, 100, cursor);
        items.push(...rel.items);
        cursor = rel.cursor;
        if (!cursor) break;
      }
      const ids = new Set(items.map((r) => r.member_id).filter(Boolean));
      const pubs = new Set(items.map((r) => (r.public_identifier ?? publicIdFromUrl(r.public_profile_url))?.toLowerCase()).filter(Boolean));
      for (const e of waiting) {
        const lead = e.lead as unknown as { linkedin_provider_id: string | null; linkedin_url: string | null } | null;
        const pub = publicIdFromUrl(lead?.linkedin_url)?.toLowerCase();
        if ((lead?.linkedin_provider_id && ids.has(lead.linkedin_provider_id)) || (pub && pubs.has(pub))) {
          await db
            .from("enrollments")
            .update({ connected_at: now.toISOString(), ...(e.status === "active" ? { next_run_at: now.toISOString() } : {}) })
            .eq("id", e.id);
          await db.from("events").insert({ type: "connection.accepted", lead_id: e.lead_id, campaign_id: e.campaign_id, sender_id: s.id, payload: { enrollment_id: e.id } });
          report.connections++;
        }
      }
    } catch (err) {
      report.errors.push(`relations ${s.id}: ${err instanceof Error ? err.message : err}`);
    }
  }
}

// ---------------------------------------------------------------- 2. advance enrollments

const DRAFT_AHEAD_MS = 24 * 3_600_000;

/** Inserts the draft for a content step: rendered now for templates, pending for AI. One per enrollment step. */
async function createStepDraft(db: Db, enrollmentId: string, step: Step, lead: Lead, owner: { full_name: string | null } | undefined, dueAt: Date) {
  const content = stepContent(step)!;
  let draft: Record<string, unknown>;
  if (content.content.mode === "template") {
    const vars = leadVars(lead, owner);
    const body = renderTemplate(content.content.template, vars);
    // a follow-up in the same thread keeps the thread's subject
    const root = step.type === "email" && !StepConfig.email.parse(step.config).new_thread ? await threadSubject(db, enrollmentId) : null;
    const subject = root ? { text: replySubject(root), missing: [] as string[] } : content.subject !== undefined ? renderTemplate(content.subject, vars) : null;
    const missing = [...new Set([...body.missing, ...(subject?.missing ?? [])])];
    // a voice note's talking points are a reminder for the sender, not sent: a gap doesn't matter
    if (missing.length && step.type !== "voice_note") {
      // a blank {{variable}}: the step's fallback copy goes to review instead, if it has one
      const fb = content.content.fallback?.trim() ? renderTemplate(content.content.fallback, vars) : null;
      if (!fb || fb.missing.length) return { created: false, missing };
      const reason = `no value for ${missing.map((m) => `{{${m}}}`).join(", ")}`;
      draft = {
        body: fb.text,
        subject: subject && !subject.missing.length ? subject.text : null,
        status: "awaiting_review",
        ai_context_snapshot: { mode: "fallback", reason, rationale: `Fallback copy: ${reason}`, vars, threaded: !!root },
      };
    } else if (step.type !== "voice_note" && hasInstructions(body.text)) {
      // [instructions] in the template: Claude writes those parts, the rest stays as written
      draft = { body: "", subject: null, status: "pending_generation", ai_context_snapshot: { mode: "fill", vars } };
    } else {
      draft = { body: body.text, subject: subject?.text ?? null, status: "awaiting_review", ai_context_snapshot: { mode: "template", vars, threaded: !!root } };
    }
  } else {
    draft = { body: "", subject: null, status: "pending_generation", ai_context_snapshot: { mode: "ai", prompt: content.content.prompt } };
  }
  const { error } = await db.from("drafts").insert({ kind: "step", enrollment_id: enrollmentId, step_id: step.id, due_at: dueAt.toISOString(), ...draft });
  if (error && !isDup(error)) throw new Error(error.message);
  return { created: !error, missing: null };
}

async function advanceEnrollments(db: Db, now: Date, report: TickReport) {
  const { data, error } = await db.rpc("claim_due_enrollments", { p_limit: 200 });
  if (error) return void report.errors.push(`claim enrollments: ${error.message}`);
  const enrollments = (data ?? []) as Enrollment[];
  if (!enrollments.length) return;

  const [steps, { data: leadRows }, owners] = await Promise.all([
    stepsFor(db, [...new Set(enrollments.map((e) => e.campaign_id))]),
    db.from("leads").select(LEAD_COLS).in("id", enrollments.map((e) => e.lead_id)),
    senderOwners(db, [...new Set(enrollments.flatMap((e) => [e.sender_id, e.email_sender_id]).filter((x): x is string => !!x))]),
  ]);
  const leads = new Map(((leadRows ?? []) as unknown as Lead[]).map((l) => [l.id, l]));

  for (const e of enrollments) {
    try {
      const lead = leads.get(e.lead_id);
      const seq = steps.get(e.campaign_id) ?? [];
      if (!lead) {
        await db.from("enrollments").update({ status: "stopped", stop_reason: "lead_deleted" }).eq("id", e.id);
        continue;
      }
      const needsReceipt = seq
        .slice(e.current_step)
        .some((s) => s.type === "branch" && (s.config as { condition?: string }).condition === "opened_message");
      const facts: Facts = {
        connected: !!e.connected_at,
        hasEmail: !!lead.email,
        hasLinkedin: !!(lead.linkedin_url || lead.linkedin_provider_id),
        openProfile: typeof lead.profile?.is_open_profile === "boolean" ? (lead.profile.is_open_profile as boolean) : null,
        openedMessage: needsReceipt && e.sender_id ? await openedLastMessage(db, e.sender_id, lead.id).catch(() => null) : null,
        fields: leadFields(lead),
      };
      const r = settle(seq, e.current_step, new Date(e.step_entered_at), facts, now);
      const base = { current_step: r.index, step_entered_at: r.enteredAt.toISOString() };
      report.advanced++;

      if (r.move.type === "complete") {
        await db.from("enrollments").update({ ...base, status: "completed", stop_reason: "finished" }).eq("id", e.id);
        report.completed++;
        continue;
      }
      if (r.move.type === "sleep") {
        await db.from("enrollments").update({ ...base, next_run_at: r.move.until.toISOString() }).eq("id", e.id);
        // Draft ahead: when a plain wait ends within 24h and leads straight into a message, write it now
        // so it can be reviewed before it is due. Branches and connection checks are left to run on time.
        const until = r.move.until;
        if (seq[r.index]?.type === "wait" && until.getTime() - now.getTime() <= DRAFT_AHEAD_MS) {
          const ahead = settle(seq, r.index, r.enteredAt, facts, until);
          if (ahead.move.type === "act" && ahead.index === r.index + 1 && stepContent(ahead.move.step)) {
            const s2 = ahead.move.step;
            const sid = s2.type === "email" ? e.email_sender_id : e.sender_id;
            if (sid) {
              const made = await createStepDraft(db, e.id, s2, lead, owners.get(sid), until);
              if (made.created) report.drafts++;
            }
          }
        }
        continue;
      }
      if (r.move.type !== "act") continue;

      const step = r.move.step;
      if (step.type === "add_tag") {
        // internal: no task, no sender needed
        const { tag } = StepConfig.add_tag.parse(step.config);
        const { error: tagErr } = await db.rpc("add_lead_tag", { p_lead: lead.id, p_tag: tag });
        if (tagErr) throw new Error(tagErr.message);
        await db
          .from("enrollments")
          .update({ current_step: r.index + 1, step_entered_at: now.toISOString(), status: "active", next_run_at: now.toISOString() })
          .eq("id", e.id);
        await db.from("events").insert({ type: "lead.tagged", lead_id: lead.id, campaign_id: e.campaign_id, payload: { tag, step_id: step.id } });
        continue;
      }
      const senderId = step.type === "email" ? e.email_sender_id : e.sender_id;
      if (!senderId) {
        await db.from("enrollments").update({ ...base, status: "failed", stop_reason: "no_sender" }).eq("id", e.id);
        continue;
      }
      const content = stepContent(step);
      const payload = { step_id: step.id, step_index: r.index };

      if (content) {
        const made = await createStepDraft(db, e.id, step, lead, owners.get(senderId), now);
        if (made.missing) {
          await db.from("enrollments").update({ ...base, status: "stopped", stop_reason: `missing_${made.missing.join("_")}` }).eq("id", e.id);
          continue;
        }
        if (made.created) report.drafts++;
      } else {
        // steps without words to approve: the task action is the step type (view_profile, like_post, invite)
        const action = step.type;
        const { error: tErr } = await db.from("tasks").insert({
          enrollment_id: e.id,
          sender_id: senderId,
          action,
          payload,
          idempotency_key: `${e.id}:${step.id}`,
          run_at: now.toISOString(),
        });
        if (tErr && !isDup(tErr)) throw new Error(tErr.message);
        if (!tErr) report.tasksQueued++;
      }
      await db.from("enrollments").update({ ...base, status: "waiting", next_run_at: null }).eq("id", e.id);
    } catch (err) {
      report.errors.push(`enrollment ${e.id}: ${err instanceof Error ? err.message : err}`);
    }
  }
}

// ---------------------------------------------------------------- 3. approved drafts -> tasks

async function queueApprovedDrafts(db: Db, now: Date, report: TickReport) {
  const { data: drafts } = await db
    .from("drafts")
    .select("id, step_id, due_at, enrollment:enrollments(id, campaign_id, sender_id, email_sender_id, status)")
    .eq("kind", "step")
    .eq("status", "approved")
    .limit(200);
  if (!drafts?.length) return;
  const steps = await stepsFor(db, [...new Set(drafts.map((d) => (d.enrollment as unknown as Enrollment | null)?.campaign_id).filter((x): x is string => !!x))]);

  for (const d of drafts) {
    const e = d.enrollment as unknown as Enrollment | null;
    if (!e || !["active", "waiting"].includes(e.status)) {
      await db.from("drafts").update({ status: "discarded" }).eq("id", d.id);
      continue;
    }
    const seq = steps.get(e.campaign_id) ?? [];
    const index = seq.findIndex((s) => s.id === d.step_id);
    const step = seq[index];
    if (!step) {
      await db.from("drafts").update({ status: "discarded", error: "step removed" }).eq("id", d.id);
      continue;
    }
    if (!isDraftStep(step.type)) {
      await db.from("drafts").update({ status: "discarded", error: "step no longer sends a message" }).eq("id", d.id);
      continue;
    }
    // draft steps: the task action is the step type (invite, message, voice_note, inmail, comment_post, email)
    const action = step.type;
    const senderId = action === "email" ? e.email_sender_id : e.sender_id;
    if (!senderId) continue;
    const { error } = await db.from("tasks").insert({
      enrollment_id: e.id,
      draft_id: d.id,
      sender_id: senderId,
      action,
      payload: { step_id: step.id, step_index: index },
      idempotency_key: `${e.id}:${step.id}`,
      // drafted ahead: hold until the step is due
      run_at: new Date(Math.max(now.getTime(), d.due_at ? new Date(d.due_at).getTime() : 0)).toISOString(),
    });
    if (error && !isDup(error)) {
      report.errors.push(`draft ${d.id}: ${error.message}`);
      continue;
    }
    await db.from("drafts").update({ status: "sending" }).eq("id", d.id);
    report.approvedQueued++;
  }
}

// ---------------------------------------------------------------- 4. execute tasks within limits

type Sender = {
  id: string;
  channel: "linkedin" | "email";
  unipile_account_id: string | null;
  limits: Limits | null;
  warmup_started_at: string | null;
  timezone: string;
  sending_window: SendingWindow | null;
  min_gap_seconds: number;
  max_gap_seconds: number;
  signature: string | null;
  invite_paused_until: string | null;
};

type Task = { id: string; enrollment_id: string | null; draft_id: string | null; sender_id: string; action: string; payload: { step_id?: string; step_index?: number }; attempts: number };

async function executeTasks(db: Db, now: Date, deadline: number, report: TickReport) {
  // every healthy sender gets a turn; claim_task returns nothing when one has no task it may run now
  const { data: senders } = await db
    .from("sender_accounts")
    .select("id, channel, unipile_account_id, limits, warmup_started_at, timezone, sending_window, min_gap_seconds, max_gap_seconds, signature, invite_paused_until")
    .eq("status", "ok")
    .not("unipile_account_id", "is", null);

  for (const s of (senders ?? []) as Sender[]) {
    if (Date.now() > deadline) break;
    const tz = s.timezone || "UTC";
    if (!inWindow(now, s.sending_window ?? DEFAULT_WINDOW, tz)) continue;
    const { day, week } = periodStarts(now, tz);
    const caps = capsFor(s.channel, s.limits, s.warmup_started_at, now);
    // LinkedIn's weekly invitation limit was hit: hold invites only, everything else keeps going
    if (s.invite_paused_until && new Date(s.invite_paused_until) > now) delete caps.invite;
    const { data: claimed, error } = await db.rpc("claim_task", {
      p_sender: s.id,
      p_caps: caps,
      p_day_start: day.toISOString(),
      p_week_start: week.toISOString(),
      p_gap_seconds: randomGap(s.min_gap_seconds, s.max_gap_seconds),
    });
    if (error) {
      report.errors.push(`claim ${s.id}: ${error.message}`);
      continue;
    }
    const task = (claimed as Task[] | null)?.[0];
    if (task) await runTask(db, s, task, report);
  }
}

async function runTask(db: Db, sender: Sender, task: Task, report: TickReport) {
  const now = new Date();
  // where a failure happened: before the send (safe to retry), during it (it may have gone out) or after it
  let phase = "before" as "before" | "sending" | "sent";
  const send = async <T,>(fn: () => Promise<T>) => {
    phase = "sending";
    const r = await fn();
    phase = "sent";
    return r;
  };
  try {
    if (!sender.unipile_account_id) throw new Error("sender has no Unipile account");
    const [{ data: e }, { data: draft }] = await Promise.all([
      db.from("enrollments").select("id, campaign_id, lead_id, email_thread_id, connected_at").eq("id", task.enrollment_id!).single(),
      task.draft_id ? db.from("drafts").select("id, body, subject, audio_path, audio_type").eq("id", task.draft_id).single() : Promise.resolve({ data: null }),
    ]);
    if (!e) throw new Error("enrollment missing");
    const { data: leadRow } = await db.from("leads").select(LEAD_COLS).eq("id", e.lead_id).single();
    const lead = leadRow as unknown as Lead | null;
    if (!lead) throw new Error("lead missing");
    // suppressed since this was queued (the suppression trigger normally stops the sequence first)
    if ((await db.rpc("lead_is_suppressed", { p_lead: lead.id })).data === true) {
      await db.from("tasks").update({ status: "cancelled", error: "Lead is suppressed" }).eq("id", task.id);
      await db.from("enrollments").update({ status: "stopped", stop_reason: "suppressed" }).eq("id", e.id).in("status", ["active", "waiting"]);
      return;
    }
    const acc = sender.unipile_account_id;
    const result: Record<string, unknown> = {};

    // LinkedIn actions need the member id; resolving it is itself a profile view
    const resolve = async () => {
      const ident = lead.linkedin_provider_id ?? publicIdFromUrl(lead.linkedin_url);
      if (!ident) throw new Error("lead has no LinkedIn profile");
      const p = await getLinkedinProfile(acc, ident);
      if (p.provider_id && p.provider_id !== lead.linkedin_provider_id) {
        await db.from("leads").update({ linkedin_provider_id: p.provider_id }).eq("id", lead.id);
        lead.linkedin_provider_id = p.provider_id;
      }
      // remember Open Profile / Premium for conditions and InMail steps
      const open = p.is_open_profile ?? p.open_profile;
      const premium = p.is_premium ?? p.premium;
      if (typeof open === "boolean" || typeof premium === "boolean") {
        const profile = { ...(lead.profile ?? {}), ...(typeof open === "boolean" ? { is_open_profile: open } : {}), ...(typeof premium === "boolean" ? { is_premium: premium } : {}) };
        await db.from("leads").update({ profile }).eq("id", lead.id);
        lead.profile = profile;
      }
      if (p.network_distance === "FIRST_DEGREE" && !e.connected_at) {
        await db.from("enrollments").update({ connected_at: now.toISOString() }).eq("id", e.id);
        e.connected_at = now.toISOString();
      }
      return p;
    };

    switch (task.action) {
      case "view_profile": {
        const p = await resolve();
        result.network_distance = p.network_distance;
        break;
      }
      case "invite": {
        if (!lead.linkedin_provider_id) await resolve();
        if (e.connected_at) {
          result.skipped = "already_connected";
          break;
        }
        const r = await send(() => sendLinkedinInvite(acc, lead.linkedin_provider_id!, draft?.body || null));
        result.invitation_id = r.invitation_id;
        break;
      }
      case "like_post": {
        if (!lead.linkedin_provider_id) await resolve();
        const cfg = await stepConfig(db, e.campaign_id, task.payload.step_id, "like_post");
        const { items } = await listLinkedinPosts(acc, lead.linkedin_provider_id!, 10);
        const post = latestOwnPost(items as UnipilePost[], now, cfg.max_age_days);
        if (!post?.social_id) {
          result.skipped = "no_recent_post";
          break;
        }
        await send(() => reactToPost(acc, post.social_id!, "like"));
        result.post = post.share_url ?? post.social_id;
        break;
      }
      case "comment_post": {
        if (!lead.linkedin_provider_id) await resolve();
        if (!draft?.body) throw new Error("no approved comment");
        const cfg = await stepConfig(db, e.campaign_id, task.payload.step_id, "comment_post");
        const { items } = await listLinkedinPosts(acc, lead.linkedin_provider_id!, 10);
        // a comment Claude wrote (or filled in) is about the newest post it saw; only post it there
        const byClaude = cfg.content.mode === "ai" || hasInstructions(cfg.content.template);
        const draftedAbout = byClaude ? (lead.recent_posts?.items?.[0]?.url ?? null) : null;
        const post = postForComment(items as UnipilePost[], draftedAbout, now, cfg.max_age_days);
        if (!post?.social_id) {
          result.skipped = draftedAbout ? "post_changed" : "no_recent_post";
          break;
        }
        await send(() => commentOnPost(acc, post.social_id!, draft.body));
        result.post = post.share_url ?? post.social_id;
        break;
      }
      case "inmail": {
        if (!lead.linkedin_provider_id) await resolve();
        if (!draft?.body) throw new Error("no approved InMail");
        const r = await send(() => sendLinkedinInMail(acc, lead.linkedin_provider_id!, draft.subject ?? "", draft.body));
        result.chat_id = r.chat_id;
        if (r.chat_id) {
          await recordSent(db, { senderId: sender.id, leadId: lead.id, channel: "linkedin", chatKey: r.chat_id, providerMessageId: r.message_id ?? null, body: draft.body }).catch(
            (err) => report.errors.push(`record ${task.id}: ${err instanceof Error ? err.message : err}`),
          );
        }
        break;
      }
      case "voice_note": {
        if (!lead.linkedin_provider_id) await resolve();
        if (!draft?.audio_path) throw new Error("no recorded voice note");
        const { data: blob, error: dlErr } = await db.storage.from(VOICE_BUCKET).download(draft.audio_path);
        if (dlErr || !blob) throw new Error(`voice note recording missing: ${dlErr?.message ?? "not found"}`);
        const file = await toVoiceFile(Buffer.from(await blob.arrayBuffer()), draft.audio_type ?? blob.type);
        const { data: conv } = await db
          .from("conversations")
          .select("unipile_chat_id")
          .eq("sender_id", sender.id)
          .eq("lead_id", lead.id)
          .eq("channel", "linkedin")
          .not("unipile_chat_id", "is", null)
          .order("last_message_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const target = conv?.unipile_chat_id ? { chatId: conv.unipile_chat_id } : { providerId: lead.linkedin_provider_id! };
        const r = await send(() => sendLinkedinVoice(acc, target, file));
        const chatId = r.chat_id ?? conv?.unipile_chat_id ?? null;
        result.chat_id = chatId;
        result.format = file.converted ? "m4a (converted)" : file.filename.split(".").pop();
        if (chatId) {
          await recordSent(db, { senderId: sender.id, leadId: lead.id, channel: "linkedin", chatKey: chatId, providerMessageId: r.message_id ?? null, body: "[Voice note]" }).catch(
            (err) => report.errors.push(`record ${task.id}: ${err instanceof Error ? err.message : err}`),
          );
        }
        break;
      }
      case "message": {
        if (!lead.linkedin_provider_id) await resolve();
        if (!draft?.body) throw new Error("no approved message");
        const r = await send(() => sendLinkedinMessage(acc, lead.linkedin_provider_id!, draft.body));
        result.chat_id = r.chat_id;
        if (r.chat_id) {
          await recordSent(db, { senderId: sender.id, leadId: lead.id, channel: "linkedin", chatKey: r.chat_id, providerMessageId: r.message_id ?? null, body: draft.body }).catch(
            (err) => report.errors.push(`record ${task.id}: ${err instanceof Error ? err.message : err}`),
          );
        }
        break;
      }
      case "email": {
        if (!lead.email) throw new Error("lead has no email");
        if (!draft?.body) throw new Error("no approved email");
        const seq = (await stepsFor(db, [e.campaign_id])).get(e.campaign_id) ?? [];
        const step = seq.find((x) => x.id === task.payload.step_id);
        const newThread = step?.type === "email" ? StepConfig.email.parse(step.config).new_thread : true;
        const replyTo = newThread ? null : e.email_thread_id;
        // replying in a thread: the subject must match it, or mail clients split the conversation
        let subject = draft.subject || "(no subject)";
        if (replyTo && !/^\s*re\s*:/i.test(subject)) subject = replySubject((await threadSubject(db, e.id)) ?? subject);
        const r = await send(() =>
          sendEmail({
            accountId: acc,
            to: { email: lead.email!, name: lead.full_name },
            subject,
            html: textToHtml(draft.body, sender.signature),
            replyTo,
            trackingKey: task.id,
          }),
        );
        result.tracking_id = r.tracking_id;
        await recordSent(db, {
          senderId: sender.id,
          leadId: lead.id,
          channel: "email",
          chatKey: emailChatKey(sender.id, lead.id),
          subject: subject.replace(/^(\s*re\s*:\s*)+/i, ""),
          providerMessageId: r.provider_id ? `sent:${r.provider_id}` : null,
          body: draft.body,
        }).catch((err) => report.errors.push(`record ${task.id}: ${err instanceof Error ? err.message : err}`));
        if (r.provider_id && (newThread || !e.email_thread_id)) {
          await db.from("enrollments").update({ email_thread_id: r.provider_id }).eq("id", e.id);
        }
        break;
      }
      default:
        throw new Error(`unknown action ${task.action}`);
    }

    await db.from("tasks").update({ status: "done", done_at: now.toISOString(), error: null, payload: { ...task.payload, result } }).eq("id", task.id);
    if (task.draft_id) await db.from("drafts").update({ status: "sent" }).eq("id", task.draft_id);
    await db
      .from("enrollments")
      .update({ current_step: (task.payload.step_index ?? 0) + 1, step_entered_at: now.toISOString(), status: "active", next_run_at: now.toISOString() })
      .eq("id", e.id)
      .in("status", ["active", "waiting"]);
    await db.from("leads").update({ last_touched_at: now.toISOString() }).eq("id", lead.id);
    await db.from("events").insert({
      type: `task.${task.action}`,
      lead_id: lead.id,
      campaign_id: e.campaign_id,
      sender_id: sender.id,
      payload: { task_id: task.id, ...result },
    });
    report.executed++;
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    report.errors.push(`task ${task.id}: ${message}`);
    if (phase === "sent") {
      // it went out; only the bookkeeping after it failed. Never send it again.
      await db.from("tasks").update({ status: "done", done_at: now.toISOString(), error: message }).eq("id", task.id);
      if (task.draft_id) await db.from("drafts").update({ status: "sent" }).eq("id", task.draft_id);
      return;
    }
    if (task.action === "invite" && isLinkedinLimitError(err)) {
      // LinkedIn's weekly invitation limit: pause invites for this sender and try this one again later
      const until = new Date(now.getTime() + INVITE_PAUSE_MS);
      await db.from("sender_accounts").update({ invite_paused_until: until.toISOString() }).eq("id", sender.id);
      await db.from("tasks").update({ status: "queued", done_at: null, attempts: Math.max(0, task.attempts - 1), error: message, run_at: until.toISOString() }).eq("id", task.id);
      await db.from("events").insert({ type: "sender.invites_paused", sender_id: sender.id, payload: { until: until.toISOString(), reason: message.slice(0, 200) } });
      return;
    }
    if (phase === "sending" && !RETRY_SAFE.has(task.action) && !definitelyNotSent(err)) {
      // a timeout or 5xx mid-send: it may have reached the lead, so a person checks before anything else goes out
      const where = task.action === "email" ? "the mailbox's Sent folder" : task.action === "comment_post" ? "the comments on their post" : "the LinkedIn chat";
      const why = `May have been sent: the send failed before Unipile confirmed it (${message.slice(0, 200)}). Check ${where} before sending again.`;
      await db.from("tasks").update({ status: "failed", error: why }).eq("id", task.id);
      if (task.draft_id) await db.from("drafts").update({ status: "failed", error: why }).eq("id", task.draft_id);
      if (task.enrollment_id) await db.from("enrollments").update({ status: "failed", stop_reason: "send_interrupted" }).eq("id", task.enrollment_id);
      report.failed++;
      return;
    }
    // 4xx from Unipile other than rate limits won't succeed on retry (a repeated invite is refused, so invites retry)
    const permanent = err instanceof UnipileError && err.status >= 400 && err.status < 500 && err.status !== 429;
    if (permanent || task.attempts >= MAX_ATTEMPTS) {
      await db.from("tasks").update({ status: "failed", error: message }).eq("id", task.id);
      if (task.draft_id) await db.from("drafts").update({ status: "failed", error: message }).eq("id", task.draft_id);
      if (task.enrollment_id) await db.from("enrollments").update({ status: "failed", stop_reason: `send_failed: ${message.slice(0, 120)}` }).eq("id", task.enrollment_id);
      report.failed++;
    } else {
      await db
        .from("tasks")
        .update({ status: "queued", done_at: null, error: message, run_at: new Date(now.getTime() + retryDelayMinutes(task.attempts) * 60_000).toISOString() })
        .eq("id", task.id);
    }
  }
}

/** A step's parsed config, read when the task runs (the step may have been edited since it was queued). */
async function stepConfig<T extends "like_post" | "comment_post">(db: Db, campaignId: string, stepId: string | undefined, type: T) {
  const seq = (await stepsFor(db, [campaignId])).get(campaignId) ?? [];
  const step = seq.find((x) => x.id === stepId && x.type === type);
  return StepConfig[type].parse(step?.config ?? (type === "comment_post" ? { content: { mode: "template" } } : {})) as ReturnType<(typeof StepConfig)[T]["parse"]>;
}

// ---------------------------------------------------------------- 5. interrupted sends

/** A task claimed long ago never finished: it may or may not have gone out, so fail it rather than risk a double send. */
async function failInterrupted(db: Db, now: Date) {
  const cutoff = new Date(now.getTime() - 30 * 60_000).toISOString();
  const { data } = await db
    .from("tasks")
    .update({ status: "failed", error: "Interrupted while sending. Check the conversation before sending again." })
    .eq("status", "claimed")
    .lt("done_at", cutoff)
    .select("id, enrollment_id, draft_id");
  for (const t of data ?? []) {
    if (t.draft_id) await db.from("drafts").update({ status: "failed", error: "interrupted" }).eq("id", t.draft_id);
    if (t.enrollment_id) await db.from("enrollments").update({ status: "failed", stop_reason: "send_interrupted" }).eq("id", t.enrollment_id);
  }
}

// ---------------------------------------------------------------- entry

export async function runTick(opts: { budgetMs?: number } = {}): Promise<TickReport> {
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? 45_000);
  const now = new Date();
  const db = createAdminClient();
  const report: TickReport = { connections: 0, advanced: 0, completed: 0, drafts: 0, tasksQueued: 0, approvedQueued: 0, executed: 0, failed: 0, errors: [] };

  await failInterrupted(db, now);
  await syncConnections(db, now, report);
  await advanceEnrollments(db, now, report);
  await queueApprovedDrafts(db, now, report);
  await executeTasks(db, now, deadline, report);
  // runs come every 15 minutes on Hobby: keep giving senders turns while the gap between actions allows,
  // so a sender isn't held to one action per run. claim_task enforces the gap, caps and window each time.
  while (Date.now() + LOOP_PAUSE_MS + 60_000 < deadline && (await hasDueTasks(db))) {
    await new Promise((r) => setTimeout(r, LOOP_PAUSE_MS));
    await executeTasks(db, new Date(), deadline, report);
  }
  return report;
}

const LOOP_PAUSE_MS = 20_000;

async function hasDueTasks(db: Db) {
  const { count } = await db.from("tasks").select("id", { count: "exact", head: true }).eq("status", "queued").lte("run_at", new Date().toISOString());
  return (count ?? 0) > 0;
}
