import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { BRIEF_FIELDS } from "@/lib/campaigns/brief";
import { STEP_TYPES, defaultConfig, type StepType } from "@/lib/campaigns/steps";
import { SUPPRESSION_REASONS } from "@/lib/leads/suppression";
import { PERIODS } from "@/lib/analytics/rates";
import { getLead, listLeads, listLists, safeSearch } from "@/lib/services/leads";
import { getCampaign, listCampaigns } from "@/lib/services/campaigns";
import { listSenders } from "@/lib/services/senders";
import { loadQueue } from "@/lib/services/approvals";
import { loadInbox, loadThread } from "@/lib/services/inbox";
import { loadAnalytics } from "@/lib/services/analytics";
import { ensureList, importBatch, finishImport } from "@/lib/services/import-actions";
import { resolveReview } from "@/lib/services/lead-source-actions";
import { addSuppressions } from "@/lib/services/suppression-actions";
import { saveSequence } from "@/lib/services/sequence-actions";
import { enrollList, launchCampaign, pauseCampaign } from "@/lib/services/enroll-actions";
import { discardDraft, regenerateDraft } from "@/lib/services/draft-actions";
import { setBooked, setHandled, setSentiment, writeReply } from "@/lib/services/inbox-actions";
import { checkHubspot, enrichWithApollo } from "@/lib/services/enrich-actions";
import { listClaySubroutines } from "@/lib/services/clay";
import { runClaySubroutine } from "@/lib/services/clay-actions";
import { createWebhook, deleteWebhook, pauseWebhook, resendDelivery, testWebhook, updateWebhook } from "@/lib/services/webhook-actions";
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_NAMES } from "@/lib/webhooks/events";

/**
 * Everything an agent can do, defined once: the REST API (/api/v1) and the MCP server (/api/mcp)
 * are both built from this list. Each operation runs as the API key's owner.
 *
 * Approving drafts and sending messages are deliberately missing: every message is approved by
 * a person in Outto (spec, section 1). Agents can read, prepare, rewrite and discard.
 */
export class OpError extends Error {
  constructor(public status: 400 | 403 | 404 | 409 | 422 | 503, message: string) {
    super(message);
  }
}

export type Op = {
  name: string;
  title: string;
  description: string;
  method: "GET" | "POST";
  /** REST path under /api/v1, with {param} segments that come from the input */
  path: string;
  input: z.ZodObject;
  readOnly: boolean;
  run: (input: never) => Promise<unknown>;
};

const id = z.uuid();
const page = z.coerce.number().int().min(1).max(10_000).optional().describe("Page number, from 1 (50 per page)");

function op<S extends z.ZodObject>(o: Omit<Op, "input" | "run"> & { input: S; run: (input: z.infer<S>) => Promise<unknown> }): Op {
  return o as unknown as Op;
}

/** Unwraps `{ ok: false, error }` results from server actions. */
function check<T extends { ok?: boolean; error?: string; message?: string }>(r: T): T {
  if (r && r.ok === false) throw new OpError(422, r.error ?? r.message ?? "That didn't work.");
  return r;
}
const form = (entries: Record<string, string | string[] | undefined>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) f.append(k, x);
  return f;
};
const found = <T,>(x: T | null | undefined, what: string): T => {
  if (!x) throw new OpError(404, `${what} not found.`);
  return x;
};

const LeadIn = z.object({
  full_name: z.string().max(500).optional(),
  first_name: z.string().max(500).optional(),
  last_name: z.string().max(500).optional(),
  title: z.string().max(500).optional(),
  email: z.string().max(320).optional(),
  linkedin_url: z.string().max(500).optional(),
  location: z.string().max(500).optional(),
  company_name: z.string().max(500).optional(),
  company_domain: z.string().max(255).optional(),
  properties: z.record(z.string().max(80), z.string().max(2000)).optional().describe("Extra columns kept on the lead"),
});

const Step = z.object({
  id: id.optional().describe("Keep a step's id to keep its history; leave out for a new step"),
  type: z.enum(STEP_TYPES),
  config: z.record(z.string(), z.unknown()).optional().describe("Step settings; defaults are used when left out"),
});

const STEP_HELP = [
  "Steps run in order. Config by type:",
  "view_profile {} (also learns whether they have an Open Profile);",
  "like_post { max_age_days: 1-365 } (likes their newest own post; skipped if none is that recent);",
  "comment_post { content: Content, max_age_days: 1-365 } (public comment on their newest own post, up to 1250 characters);",
  "invite { note: null | Content } (note up to 300 characters);",
  "wait_connected { timeout_days: 1-60, on_timeout: Jump };",
  "message { content: Content } (1st-degree connections only);",
  "voice_note { notes: string } (the sender records it themselves in Approvals, up to a minute; notes only remind them what to say; 1st-degree connections only);",
  "inmail { subject: string, content: Content, open_profile_only: boolean } (open_profile_only: true sends only free InMails to Open Profiles and skips everyone else; needs a view_profile step first);",
  "email { subject: string, content: Content, new_thread: boolean } (an AI email with an empty subject gets one from Claude);",
  "wait { days: 1-60 };",
  "branch { condition: 'connected' | 'has_email' | 'has_linkedin' | 'opened_message' | 'open_profile' | 'field', field?: string, op?: 'is_set' | 'not_set' | 'equals' | 'contains', value?: string, if_true: Jump, if_false: Jump } (field: a lead column such as title, location, company, email, tags, or a custom property);",
  "add_tag { tag: string } (adds a tag to the lead; no LinkedIn action).",
  "Content = { mode: 'template', template: 'Hi {{first_name|there}}, …' } or { mode: 'ai', prompt: 'what this message should do' }.",
  "In a template, text in [square brackets] is an instruction: Claude writes just that part for each lead and keeps the rest word for word, e.g. 'Hi {{first_name}}, [one line about their latest post]. Worth a chat?'.",
  "Add fallback: 'plain template' to AI or bracketed steps: it goes for review instead when Claude can't write the message or a {{variable}} is blank.",
  "Jump = { to: 'next' } | { to: 'end' } | { to: 'step', step_id }. Give steps ids to jump to them.",
].join(" ");

export const OPS: Op[] = [
  op({
    name: "whoami",
    title: "Who am I",
    description: "The Outto member this API key acts as.",
    method: "GET",
    path: "/me",
    input: z.object({}),
    readOnly: true,
    run: async () => {
      const u = await requireUser();
      return { id: u.id, email: u.email, full_name: u.full_name, role: u.role, timezone: u.timezone };
    },
  }),

  // ---------------------------------------------------------------- leads
  op({
    name: "list_leads",
    title: "List leads",
    description: "Leads, newest first, 50 per page. Search matches name, email, title and location. Filter by list.",
    method: "GET",
    path: "/leads",
    input: z.object({ q: z.string().max(80).optional().describe("Search text"), list_id: id.optional(), page }),
    readOnly: true,
    run: (i) => listLeads({ q: i.q, list: i.list_id, page: i.page }),
  }),
  op({
    name: "get_lead",
    title: "Get a lead",
    description: "One lead with company, lists, campaigns, suppression status and recent activity.",
    method: "GET",
    path: "/leads/{lead_id}",
    input: z.object({ lead_id: id }),
    readOnly: true,
    run: async (i) => found(await getLead(i.lead_id), "Lead"),
  }),
  op({
    name: "create_leads",
    title: "Add leads",
    description:
      "Adds up to 250 leads to a list (an existing list_id, or a new list called list_name). Each needs an email or a LinkedIn profile URL. Matches existing leads by email and LinkedIn URL, and reports how many are suppressed.",
    method: "POST",
    path: "/leads",
    input: z
      .object({ list_id: id.optional(), list_name: z.string().trim().min(1).max(80).optional(), leads: z.array(LeadIn).min(1).max(250) })
      .refine((v) => v.list_id || v.list_name, "Give list_id or list_name."),
    readOnly: false,
    run: async (i) => {
      const listId = await ensureList({ listId: i.list_id, name: i.list_name, source: { type: "api" } });
      const rows = i.leads.map((l) => ({
        full_name: l.full_name ?? null,
        first_name: l.first_name ?? null,
        last_name: l.last_name ?? null,
        title: l.title ?? null,
        email: l.email ?? null,
        linkedin_url: l.linkedin_url ?? null,
        location: l.location ?? null,
        company_name: l.company_name ?? null,
        company_domain: l.company_domain ?? null,
        properties: l.properties ?? {},
      }));
      const r = await importBatch(listId, rows, "api");
      await finishImport(listId, r);
      return { list_id: listId, ...r };
    },
  }),
  op({
    name: "list_lists",
    title: "List lead lists",
    description: "Lead lists with how many people are in each.",
    method: "GET",
    path: "/lists",
    input: z.object({}),
    readOnly: true,
    run: () => listLists(),
  }),
  op({
    name: "add_to_list",
    title: "Add leads to a list",
    description: "Adds existing leads (up to 500) to a list. Leads already in it are left alone.",
    method: "POST",
    path: "/lists/{list_id}/leads",
    input: z.object({ list_id: id, lead_ids: z.array(id).min(1).max(500) }),
    readOnly: false,
    run: async (i) => {
      const supabase = await createClient();
      found((await supabase.from("lead_lists").select("id").eq("id", i.list_id).maybeSingle()).data, "List");
      const { error } = await supabase
        .from("lead_list_members")
        .upsert(i.lead_ids.map((lead_id) => ({ list_id: i.list_id, lead_id })), { onConflict: "list_id,lead_id", ignoreDuplicates: true });
      if (error) throw new OpError(422, error.message);
      return { list_id: i.list_id, added: i.lead_ids.length };
    },
  }),
  op({
    name: "list_review",
    title: "People waiting for review on a list",
    description:
      "People an import found who are already in another list or campaign. They wait here, outside the list, until someone adds them or leaves them out. Shows where else each one is.",
    method: "GET",
    path: "/lists/{list_id}/review",
    input: z.object({ list_id: id }),
    readOnly: true,
    run: async (i) => {
      const supabase = await createClient();
      found((await supabase.from("lead_lists").select("id").eq("id", i.list_id).maybeSingle()).data, "List");
      const { data, error, count } = await supabase
        .from("lead_list_reviews")
        .select("lead_id, other_lists, other_campaigns, created_at, lead:leads(full_name, title, linkedin_url)", { count: "exact" })
        .eq("list_id", i.list_id)
        .order("created_at")
        .limit(500);
      if (error) throw new OpError(422, error.message);
      return { list_id: i.list_id, waiting: count ?? 0, people: data ?? [] };
    },
  }),
  op({
    name: "resolve_review",
    title: "Add or leave out people waiting for review",
    description: "Adds people waiting in a list's review queue to the list (add: true) or leaves them out (add: false). Without lead_ids, applies to everyone waiting.",
    method: "POST",
    path: "/lists/{list_id}/review",
    input: z.object({ list_id: id, add: z.boolean(), lead_ids: z.array(id).min(1).max(500).optional() }),
    readOnly: false,
    run: async (i) => {
      const r = await resolveReview({ listId: i.list_id, leadIds: i.lead_ids, add: i.add });
      if (r.error) throw new OpError(422, r.error);
      return { list_id: i.list_id, resolved: r.resolved };
    },
  }),
  op({
    name: "list_suppressions",
    title: "List suppressions",
    description: "People and companies Outto never contacts. Search by email, domain or LinkedIn URL.",
    method: "GET",
    path: "/suppressions",
    input: z.object({ q: z.string().max(80).optional(), page }),
    readOnly: true,
    run: async (i) => {
      const supabase = await createClient();
      const from = ((i.page ?? 1) - 1) * 50;
      let q = supabase.from("suppressions").select("id, lead_id, email, domain, linkedin_url, reason, source, note, expires_at, created_at", { count: "exact" });
      const s = safeSearch(i.q);
      if (s) q = q.or(`email.ilike.%${s}%,domain.ilike.%${s}%,linkedin_url.ilike.%${s}%`);
      const { data, count, error } = await q.order("created_at", { ascending: false }).range(from, from + 49);
      if (error) throw new OpError(422, error.message);
      return { rows: data ?? [], total: count ?? 0, page: i.page ?? 1 };
    },
  }),
  op({
    name: "add_suppressions",
    title: "Suppress people or companies",
    description: "Never contact these emails, domains or LinkedIn profile URLs (up to 2,000). Optional expiry in days.",
    method: "POST",
    path: "/suppressions",
    input: z.object({
      values: z.array(z.string().max(500)).min(1).max(2000).describe("Emails, domains or LinkedIn profile URLs"),
      reason: z.enum(SUPPRESSION_REASONS),
      note: z.string().max(300).optional(),
      expires_days: z.number().int().min(0).max(3650).optional(),
    }),
    readOnly: false,
    run: async (i) => {
      const r = await addSuppressions(undefined, form({ values: i.values.join("\n"), reason: i.reason, note: i.note, expires_days: i.expires_days ? String(i.expires_days) : undefined }));
      if (r?.error) throw new OpError(422, r.error);
      return { message: r?.ok, invalid: r?.invalid ?? [] };
    },
  }),
  op({
    name: "enrich_with_apollo",
    title: "Enrich leads with Apollo",
    description: "Finds emails and company data for up to 100 leads with Apollo.",
    method: "POST",
    path: "/leads/enrich/apollo",
    input: z.object({ lead_ids: z.array(id).min(1).max(100) }),
    readOnly: false,
    run: async (i) => check(await enrichWithApollo(i.lead_ids)),
  }),
  op({
    name: "check_hubspot",
    title: "Check leads in HubSpot",
    description: "Links up to 100 leads to HubSpot and suppresses customers and people with an open deal.",
    method: "POST",
    path: "/leads/check/hubspot",
    input: z.object({ lead_ids: z.array(id).min(1).max(100) }),
    readOnly: false,
    run: async (i) => check(await checkHubspot(i.lead_ids)),
  }),

  op({
    name: "list_clay_subroutines",
    title: "List Clay subroutines",
    description: "Clay tables set up in Outto to enrich leads (by an admin, in Settings).",
    method: "GET",
    path: "/clay/subroutines",
    input: z.object({}),
    readOnly: true,
    run: () => listClaySubroutines(),
  }),
  op({
    name: "run_clay_subroutine",
    title: "Enrich leads with a Clay subroutine",
    description:
      "Sends up to 500 leads to a Clay subroutine. Clay posts results back as it finishes (seconds to minutes); they fill blank fields and the rest land in the lead's properties. Check with get_lead.",
    method: "POST",
    path: "/clay/subroutines/{subroutine_id}/run",
    input: z.object({ subroutine_id: id, lead_ids: z.array(id).min(1).max(500) }),
    readOnly: false,
    run: async (i) => check(await runClaySubroutine({ subroutineId: i.subroutine_id, leadIds: i.lead_ids })),
  }),

  // ---------------------------------------------------------------- campaigns
  op({
    name: "list_campaigns",
    title: "List campaigns",
    description: "Campaigns that aren't archived, with enrollment counts.",
    method: "GET",
    path: "/campaigns",
    input: z.object({}),
    readOnly: true,
    run: () => listCampaigns(),
  }),
  op({
    name: "get_campaign",
    title: "Get a campaign",
    description: "A campaign's brief, senders, steps and conversion numbers.",
    method: "GET",
    path: "/campaigns/{campaign_id}",
    input: z.object({ campaign_id: id }),
    readOnly: true,
    run: async (i) => {
      const c = found(await getCampaign(i.campaign_id), "Campaign");
      const { data } = await (await createClient()).rpc("analytics_campaigns");
      const stats = ((data ?? []) as { campaign_id: string }[]).find((r) => r.campaign_id === c.id) ?? null;
      return { ...c, stats };
    },
  }),
  op({
    name: "create_campaign",
    title: "Create a campaign",
    description: `Creates a draft campaign. Brief fields: ${BRIEF_FIELDS.map((f) => `${f.key} (${f.hint})`).join("; ")}. Nothing sends until it's launched.`,
    method: "POST",
    path: "/campaigns",
    input: z.object({
      name: z.string().trim().min(1).max(100),
      brief: z.object(Object.fromEntries(BRIEF_FIELDS.map((f) => [f.key, z.string().max(2000).optional()]))).optional(),
      sender_ids: z.array(id).max(50).optional(),
    }),
    readOnly: false,
    run: async (i) => {
      const user = await requireUser();
      const { data, error } = await (await createClient())
        .from("campaigns")
        .insert({ name: i.name, owner_user_id: user.id, brief: i.brief ?? {}, sender_ids: i.sender_ids ?? [] })
        .select("id, name, status")
        .single();
      if (error) throw new OpError(422, error.message);
      return data;
    },
  }),
  op({
    name: "update_campaign",
    title: "Update a campaign",
    description: "Changes a campaign's name, brief (fields given are replaced, others kept) or senders.",
    method: "POST",
    path: "/campaigns/{campaign_id}",
    input: z.object({
      campaign_id: id,
      name: z.string().trim().min(1).max(100).optional(),
      brief: z.object(Object.fromEntries(BRIEF_FIELDS.map((f) => [f.key, z.string().max(2000).optional()]))).optional(),
      sender_ids: z.array(id).max(50).optional(),
    }),
    readOnly: false,
    run: async (i) => {
      const c = found(await getCampaign(i.campaign_id), "Campaign");
      const patch: Record<string, unknown> = {};
      if (i.name) patch.name = i.name;
      if (i.brief) patch.brief = { ...c.brief, ...i.brief };
      if (i.sender_ids) patch.sender_ids = i.sender_ids;
      if (!Object.keys(patch).length) return { id: c.id, changed: false };
      const { error } = await (await createClient()).from("campaigns").update(patch).eq("id", c.id);
      if (error) throw new OpError(422, error.message);
      return { id: c.id, changed: true };
    },
  }),
  op({
    name: "set_sequence",
    title: "Set a campaign's steps",
    description:
      `Replaces a campaign's whole sequence (up to 30 steps). ${STEP_HELP} Every AI message is still approved by a person before it sends.`,
    method: "POST",
    path: "/campaigns/{campaign_id}/steps",
    input: z.object({ campaign_id: id, steps: z.array(Step).max(30) }),
    readOnly: false,
    run: async (i) => {
      found(await getCampaign(i.campaign_id), "Campaign");
      const steps = i.steps.map((st) => ({ id: st.id ?? randomUUID(), type: st.type, config: { ...defaultConfig(st.type as StepType), ...(st.config ?? {}) } }));
      const r = await saveSequence(i.campaign_id, steps);
      if (!r.ok) throw new OpError(422, r.error ?? "Couldn't save the sequence.");
      return { campaign_id: i.campaign_id, steps };
    },
  }),
  op({
    name: "enroll_list",
    title: "Add a list to a campaign",
    description:
      "Enrolls a lead list. Skips people who are suppressed, already in this or another live campaign, or not reachable on the sequence's channels. With HubSpot on, customers and open deals are suppressed first.",
    method: "POST",
    path: "/campaigns/{campaign_id}/enroll",
    input: z.object({ campaign_id: id, list_id: id }),
    readOnly: false,
    run: async (i) => {
      const r = await enrollList(undefined, form({ campaign_id: i.campaign_id, list_id: i.list_id }));
      if (r?.error) throw new OpError(422, r.error);
      return r?.result;
    },
  }),
  op({
    name: "launch_campaign",
    title: "Launch or resume a campaign",
    description: "Starts the campaign. Messages still wait for a person to approve them in Outto.",
    method: "POST",
    path: "/campaigns/{campaign_id}/launch",
    input: z.object({ campaign_id: id }),
    readOnly: false,
    run: async (i) => {
      const r = await launchCampaign(undefined, form({ id: i.campaign_id }));
      if (r?.error) throw new OpError(422, [r.error, ...(r.issues ?? [])].join(" "));
      return { campaign_id: i.campaign_id, status: "active" };
    },
  }),
  op({
    name: "pause_campaign",
    title: "Pause a campaign",
    description: "Pauses sending. Queued sends wait until it's resumed.",
    method: "POST",
    path: "/campaigns/{campaign_id}/pause",
    input: z.object({ campaign_id: id }),
    readOnly: false,
    run: async (i) => {
      const r = await pauseCampaign(undefined, form({ id: i.campaign_id }));
      if (r?.error) throw new OpError(422, r.error);
      return { campaign_id: i.campaign_id, status: "paused" };
    },
  }),
  op({
    name: "get_analytics",
    title: "Analytics",
    description:
      "Team totals for the period; the funnel for people first contacted in it (team, per campaign, per account); account health; what to fix first; conversion per campaign; step drop-off for one campaign; and sender usage against limits.",
    method: "GET",
    path: "/analytics",
    input: z.object({ days: z.coerce.number().pipe(z.union(PERIODS.map((p) => z.literal(p)))).optional().describe("7, 30 or 90"), campaign_id: id.optional() }),
    readOnly: true,
    run: (i) => loadAnalytics(i.days ?? 30, i.campaign_id),
  }),
  op({
    name: "list_senders",
    title: "List senders",
    description: "Connected LinkedIn and email accounts, with status and owner.",
    method: "GET",
    path: "/senders",
    input: z.object({}),
    readOnly: true,
    run: async () =>
      (await listSenders()).map((s) => ({
        id: s.id,
        channel: s.channel,
        provider: s.provider,
        name: s.display_name ?? s.handle,
        handle: s.handle,
        status: s.status,
        owner: (s.owner as unknown as { full_name: string | null } | null)?.full_name ?? null,
        limits: s.limits,
        timezone: s.timezone,
      })),
  }),

  // ---------------------------------------------------------------- drafts
  op({
    name: "list_drafts",
    title: "List drafts",
    description: "Sequence drafts: waiting for review (default), being written, or ones Claude couldn't write. Approval happens in Outto.",
    method: "GET",
    path: "/drafts",
    input: z.object({ filter: z.enum(["review", "writing", "failed"]).optional(), campaign_id: id.optional() }),
    readOnly: true,
    run: (i) => loadQueue(i.filter ?? "review", i.campaign_id),
  }),
  op({
    name: "rewrite_draft",
    title: "Rewrite a draft",
    description: "Has Claude rewrite a draft that's waiting for review, optionally following an instruction. It stays waiting for a person to approve.",
    method: "POST",
    path: "/drafts/{draft_id}/rewrite",
    input: z.object({ draft_id: id, instruction: z.string().max(1000).optional() }),
    readOnly: false,
    run: async (i) => check(await regenerateDraft({ id: i.draft_id, instruction: i.instruction })),
  }),
  op({
    name: "discard_draft",
    title: "Discard a draft",
    description: "Discards a draft so it never sends; the lead moves on to the next step.",
    method: "POST",
    path: "/drafts/{draft_id}/discard",
    input: z.object({ draft_id: id }),
    readOnly: false,
    run: async (i) => check(await discardDraft({ id: i.draft_id })),
  }),

  // ---------------------------------------------------------------- inbox
  op({
    name: "list_conversations",
    title: "List inbox conversations",
    description: "Conversations with leads: needing a reply (default), interested, or all. Filter by sender or campaign.",
    method: "GET",
    path: "/inbox",
    input: z.object({ filter: z.enum(["needs_reply", "interested", "all"]).optional(), sender_id: id.optional(), campaign_id: id.optional() }),
    readOnly: true,
    run: (i) => loadInbox({ filter: i.filter ?? "needs_reply", sender: i.sender_id, campaign: i.campaign_id }),
  }),
  op({
    name: "get_conversation",
    title: "Get a conversation",
    description: "A conversation's messages, lead, label and any reply draft waiting for review.",
    method: "GET",
    path: "/inbox/{conversation_id}",
    input: z.object({ conversation_id: id }),
    readOnly: true,
    run: async (i) => found(await loadThread(i.conversation_id), "Conversation"),
  }),
  op({
    name: "draft_reply",
    title: "Draft a reply",
    description: "Has Claude write (or rewrite, with an instruction) the reply draft for a conversation. A person reviews and sends it in Outto.",
    method: "POST",
    path: "/inbox/{conversation_id}/draft",
    input: z.object({ conversation_id: id, instruction: z.string().max(500).optional() }),
    readOnly: false,
    run: async (i) => check(await writeReply({ conversationId: i.conversation_id, instruction: i.instruction })),
  }),
  op({
    name: "label_conversation",
    title: "Label a conversation",
    description: "Sets the reply label. opt_out also suppresses the lead.",
    method: "POST",
    path: "/inbox/{conversation_id}/label",
    input: z.object({ conversation_id: id, sentiment: z.enum(["interested", "neutral", "not_interested", "ooo", "opt_out"]) }),
    readOnly: false,
    run: async (i) => check(await setSentiment({ conversationId: i.conversation_id, sentiment: i.sentiment })),
  }),
  op({
    name: "mark_conversation_done",
    title: "Mark a conversation done",
    description: "Marks a conversation as handled (done: true) or as needing a reply again (done: false).",
    method: "POST",
    path: "/inbox/{conversation_id}/done",
    input: z.object({ conversation_id: id, done: z.boolean() }),
    readOnly: false,
    run: async (i) => check(await setHandled({ conversationId: i.conversation_id, done: i.done })),
  }),
  op({
    name: "mark_booked",
    title: "Mark a meeting booked",
    description: "Marks the lead booked (stopping their sequence), or not booked.",
    method: "POST",
    path: "/inbox/{conversation_id}/booked",
    input: z.object({ conversation_id: id, booked: z.boolean() }),
    readOnly: false,
    run: async (i) => check(await setBooked({ conversationId: i.conversation_id, booked: i.booked })),
  }),
  op({
    name: "list_webhook_events",
    title: "List webhook events",
    description: "The events a webhook endpoint can subscribe to.",
    method: "GET",
    path: "/webhooks/events",
    input: z.object({}),
    readOnly: true,
    run: async () => WEBHOOK_EVENTS,
  }),
  op({
    name: "list_webhooks",
    title: "List webhook endpoints",
    description: "The workspace's webhook endpoints: URL, events, and whether each is on, paused or not yet enabled.",
    method: "GET",
    path: "/webhooks",
    input: z.object({}),
    readOnly: true,
    run: async () => {
      const { data } = await (await createClient()).from("webhook_endpoints").select("id, url, description, events, status, status_detail, last_success_at, created_at").order("created_at");
      return data ?? [];
    },
  }),
  op({
    name: "create_webhook",
    title: "Add a webhook endpoint",
    description:
      "Adds an https endpoint for the given events and returns its signing secret (shown once). It starts off: call test_webhook to send a signed ping and turn it on. Admins only.",
    method: "POST",
    path: "/webhooks",
    input: z.object({ url: z.url(), events: z.array(z.enum(WEBHOOK_EVENT_NAMES)).min(1), description: z.string().max(200).optional() }),
    readOnly: false,
    run: async (i) => check(await createWebhook(i)),
  }),
  op({
    name: "update_webhook",
    title: "Change a webhook endpoint",
    description: "Replaces an endpoint's URL, events and description. A changed URL must be tested again before it gets events. Admins only.",
    method: "POST",
    path: "/webhooks/{webhook_id}",
    input: z.object({ webhook_id: id, url: z.url(), events: z.array(z.enum(WEBHOOK_EVENT_NAMES)).min(1), description: z.string().max(200).optional() }),
    readOnly: false,
    run: async (i) => check(await updateWebhook(i.webhook_id, i)),
  }),
  op({
    name: "test_webhook",
    title: "Test and enable a webhook",
    description: "Sends a signed ping to the endpoint. On a 2xx answer the endpoint is turned on. Admins only.",
    method: "POST",
    path: "/webhooks/{webhook_id}/test",
    input: z.object({ webhook_id: id }),
    readOnly: false,
    run: async (i) => check(await testWebhook(i.webhook_id)),
  }),
  op({
    name: "pause_webhook",
    title: "Pause or resume a webhook",
    description: "paused: true stops deliveries (they queue up); false resumes and sends what queued. Admins only.",
    method: "POST",
    path: "/webhooks/{webhook_id}/pause",
    input: z.object({ webhook_id: id, paused: z.boolean() }),
    readOnly: false,
    run: async (i) => check(await pauseWebhook(i.webhook_id, i.paused)),
  }),
  op({
    name: "delete_webhook",
    title: "Delete a webhook endpoint",
    description: "Deletes the endpoint and its delivery log. Admins only.",
    method: "POST",
    path: "/webhooks/{webhook_id}/delete",
    input: z.object({ webhook_id: id }),
    readOnly: false,
    run: async (i) => check(await deleteWebhook(i.webhook_id)),
  }),
  op({
    name: "list_webhook_deliveries",
    title: "List webhook deliveries",
    description: "Recent deliveries to one endpoint, newest first, with attempts, status code and last error.",
    method: "GET",
    path: "/webhooks/{webhook_id}/deliveries",
    input: z.object({ webhook_id: id, page }),
    readOnly: true,
    run: async (i) => {
      const from = ((i.page ?? 1) - 1) * 50;
      const { data } = await (await createClient())
        .from("webhook_deliveries")
        .select("id, event_type, status, attempts, last_status, last_error, next_attempt_at, created_at, delivered_at")
        .eq("endpoint_id", i.webhook_id)
        .order("created_at", { ascending: false })
        .range(from, from + 49);
      return data ?? [];
    },
  }),
  op({
    name: "resend_webhook_delivery",
    title: "Send a delivery again",
    description: "Queues a delivered or failed delivery to be sent again with the same payload. Admins only.",
    method: "POST",
    path: "/webhooks/deliveries/{delivery_id}/resend",
    input: z.object({ delivery_id: id }),
    readOnly: false,
    run: async (i) => check(await resendDelivery(i.delivery_id)),
  }),
];

export const opByName = new Map(OPS.map((o) => [o.name, o]));
