import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { hubspotConfigured } from "@/lib/env";
import {
  HubspotError,
  contactsWithOpenDeals,
  createContact,
  createDeal,
  createEmail as createEmailOnce,
  createNote as createNoteOnce,
  findEngagement,
  getContact,
  hubspotContactsByEmail,
  hubspotContactsByName,
  updateContact,
} from "@/lib/hubspot";
import { dealName, matchContactByName, noteHtml, parseHubspotSettings, shouldSetLeadStatus, splitName, type HubspotSettings } from "./hubspot-settings";

type Db = ReturnType<typeof createAdminClient>;

const MAX_ATTEMPTS = 6;
const BACKOFF_MIN = [1, 5, 30, 120, 360];
const WORST_JOB_MS = 60_000;

type Job = { id: number; event_id: number; event_type: string; lead_id: string | null; attempts: number };
type Event = { id: number; type: string; lead_id: string; campaign_id: string | null; sender_id: string | null; user_id: string | null; payload: Record<string, unknown>; created_at: string };
type Lead = {
  id: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  email: string | null;
  linkedin_url: string | null;
  hubspot_id: string | null;
  hubspot_deal_id: string | null;
  company: { name: string | null } | null;
};

export async function hubspotSettings(db: Db): Promise<{ enabled: boolean; settings: HubspotSettings }> {
  // one workspace at most has HubSpot on; the worker uses its settings
  const { data } = await db.from("integrations").select("enabled, settings").eq("kind", "hubspot").order("enabled", { ascending: false }).limit(1).maybeSingle();
  return { enabled: !!data?.enabled, settings: parseHubspotSettings(data?.settings) };
}

/** Finds or creates the lead's HubSpot contact and remembers its id, or says why it was skipped. */
async function ensureContact(db: Db, lead: Lead, settings: HubspotSettings): Promise<{ id: string } | { skip: string }> {
  if (lead.hubspot_id) return { id: lead.hubspot_id };
  let id: string | null = null;
  const name = splitName(lead.full_name, lead.first_name, lead.last_name);
  if (lead.email) {
    const found = await hubspotContactsByEmail([lead.email.toLowerCase()]);
    id = found[0]?.id ?? null;
  } else {
    if (!settings.contacts_without_email) return { skip: "no email, and leads without an email are off" };
    if (!name.firstname || !name.lastname) return { skip: "no email and no full name to match on" };
    // no email to match on: look for the same person by name (and company) before creating one
    const m = matchContactByName({ ...name, company: lead.company?.name }, await hubspotContactsByName(name.firstname, name.lastname));
    if (m === "ambiguous") return { skip: "no email, and several HubSpot contacts have this name" };
    id = m;
  }
  if (!id) {
    const props: Record<string, string> = { ...name };
    if (lead.email) props.email = lead.email.toLowerCase();
    if (lead.title) props.jobtitle = lead.title;
    if (lead.company?.name) props.company = lead.company.name;
    try {
      id = (await createContact(props)).id;
    } catch (err) {
      // created meanwhile (or by someone else): HubSpot names the existing contact
      const existing = err instanceof HubspotError && err.status === 409 ? /Existing ID:\s*(\d+)/i.exec(err.message)?.[1] : null;
      if (!existing) throw err;
      id = existing;
    }
  }
  await db.from("leads").update({ hubspot_id: id }).eq("id", lead.id);
  lead.hubspot_id = id;
  return { id: id! };
}

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

async function draftFor(db: Db, ev: Event) {
  let draftId = str(ev.payload.draft_id);
  const taskId = str(ev.payload.task_id);
  if (!draftId && taskId) draftId = (await db.from("tasks").select("draft_id").eq("id", taskId).maybeSingle()).data?.draft_id ?? null;
  if (!draftId) return null;
  return (await db.from("drafts").select("body, subject").eq("id", draftId).maybeSingle()).data;
}

/** Logs one activity event on HubSpot. Returns what was created, or a reason it was skipped. */
async function syncEvent(db: Db, ev: Event, lead: Lead, settings: HubspotSettings, retry = false): Promise<{ skipped?: string; [k: string]: unknown }> {
  // on a retry the earlier attempt may have created it before timing out
  const createNote = async (o: Parameters<typeof createNoteOnce>[0]) => {
    const found = retry ? await findEngagement("notes", o.contactId, o.at) : null;
    return found ? { id: found } : createNoteOnce(o);
  };
  const createEmail = async (o: Parameters<typeof createEmailOnce>[0]) => {
    const found = retry ? await findEngagement("emails", o.contactId, o.at) : null;
    return found ? { id: found } : createEmailOnce(o);
  };
  const contact = await ensureContact(db, lead, settings);
  if ("skip" in contact) return { skipped: contact.skip };
  const contactId = contact.id;

  const [{ data: sender }, { data: campaign }] = await Promise.all([
    ev.sender_id ? db.from("sender_accounts").select("display_name, handle").eq("id", ev.sender_id).maybeSingle() : Promise.resolve({ data: null }),
    ev.campaign_id ? db.from("campaigns").select("name").eq("id", ev.campaign_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const senderName = sender?.display_name || sender?.handle || null;
  const meta = [senderName && `via ${senderName}`, campaign?.name && `Campaign: ${campaign.name}`, "Logged by Outto"];
  const leadName = lead.full_name ?? lead.email ?? "Lead";

  switch (ev.type) {
    case "task.invite":
    case "task.message": {
      const d = await draftFor(db, ev);
      const title = ev.type === "task.invite" ? "LinkedIn invite sent" : "LinkedIn message sent";
      const note = await createNote({ contactId, at: ev.created_at, html: noteHtml({ title, meta, body: d?.body }) });
      return { contactId, noteId: note.id };
    }
    case "task.email": {
      const d = await draftFor(db, ev);
      const email = await createEmail({
        contactId,
        at: ev.created_at,
        direction: "outgoing",
        subject: d?.subject ?? null,
        text: d?.body ?? "",
        from: { email: sender?.handle ?? null, name: sender?.display_name },
        to: { email: lead.email, name: leadName },
      });
      return { contactId, emailId: email.id };
    }
    case "reply.received":
    case "reply.sent": {
      const convId = str(ev.payload.conversation_id);
      const { data: conv } = convId ? await db.from("conversations").select("channel, subject").eq("id", convId).maybeSingle() : { data: null };
      const channel = str(ev.payload.channel) ?? conv?.channel ?? "linkedin";
      let body: string | null = null;
      let subject: string | null = conv?.subject ?? null;
      let at = ev.created_at;
      if (ev.type === "reply.received") {
        const msgId = str(ev.payload.message_id);
        const { data: m } = msgId ? await db.from("messages").select("body, subject, sent_at").eq("id", msgId).maybeSingle() : { data: null };
        body = m?.body ?? null;
        subject = m?.subject ?? subject;
        at = m?.sent_at ?? at;
      } else {
        const d = await draftFor(db, ev);
        body = d?.body ?? null;
        subject = d?.subject ?? (subject ? `Re: ${subject}` : null);
      }
      const incoming = ev.type === "reply.received";
      if (channel === "email") {
        const email = await createEmail({
          contactId,
          at,
          direction: incoming ? "incoming" : "outgoing",
          subject,
          text: body ?? "",
          from: incoming ? { email: lead.email, name: leadName } : { email: sender?.handle ?? null, name: sender?.display_name },
          to: incoming ? { email: sender?.handle ?? null, name: sender?.display_name } : { email: lead.email, name: leadName },
        });
        return { contactId, emailId: email.id };
      }
      const title = incoming ? `LinkedIn reply from ${leadName}` : "LinkedIn reply sent";
      const note = await createNote({ contactId, at, html: noteHtml({ title, meta, body }) });
      return { contactId, noteId: note.id };
    }
    case "reply.labeled": {
      const out: Record<string, unknown> = { contactId };
      if (settings.interested_status) {
        // don't undo a rep's progress: only move on from an early or empty status
        const current = (await getContact(contactId, ["hs_lead_status"])).properties.hs_lead_status;
        if (shouldSetLeadStatus(current, settings.interested_status)) {
          await updateContact(contactId, { hs_lead_status: settings.interested_status });
          out.leadStatus = settings.interested_status;
        } else {
          out.leadStatusKept = current;
        }
      }
      if (settings.create_deal && !lead.hubspot_deal_id) {
        // a rep may have opened a deal since enrollment: link that one rather than adding another
        const open = (await contactsWithOpenDeals([contactId])).get(contactId);
        if (open) {
          await db.from("leads").update({ hubspot_deal_id: open.id }).eq("id", lead.id);
          lead.hubspot_deal_id = open.id;
          out.existingDealId = open.id;
          return out;
        }
        const deal = await createDeal({
          contactId,
          name: dealName({ name: leadName, company: lead.company?.name }, campaign?.name),
          pipeline: settings.deal_pipeline || "default",
          stage: settings.deal_stage || "appointmentscheduled",
        });
        await db.from("leads").update({ hubspot_deal_id: deal.id }).eq("id", lead.id);
        lead.hubspot_deal_id = deal.id;
        out.dealId = deal.id;
      }
      return out;
    }
    case "meeting.booked": {
      const when = str(ev.payload.starts_at);
      const source = str(ev.payload.source) ?? "manual";
      const how = source === "manual" ? "Marked booked in Outto" : `Booked through ${source === "cal_com" ? "Cal.com" : "Calendly"}`;
      const note = await createNote({
        contactId,
        at: ev.created_at,
        html: noteHtml({ title: "Meeting booked", meta: [how, when && `Starts ${new Date(when).toUTCString()}`, campaign?.name && `Campaign: ${campaign.name}`] }),
      });
      return { contactId, noteId: note.id };
    }
    default:
      return { skipped: `unsupported event ${ev.type}` };
  }
}

function retryable(err: unknown) {
  if (!(err instanceof HubspotError)) return true; // network, timeout
  return err.status === 0 || err.status === 401 || err.status === 403 || err.status === 429 || err.status >= 500;
}

export type HubspotSyncReport = { done: number; skipped: number; retried: number; failed: number; errors: string[] };

export async function runHubspotSync(db: Db, deadline: number): Promise<HubspotSyncReport> {
  const report: HubspotSyncReport = { done: 0, skipped: 0, retried: 0, failed: 0, errors: [] };
  if (!hubspotConfigured) return report;
  const { enabled, settings } = await hubspotSettings(db);
  if (!enabled) return report;

  let halt = false;
  while (!halt && Date.now() + WORST_JOB_MS < deadline) {
    const { data, error } = await db.rpc("claim_hubspot_jobs", { p_limit: 10 });
    if (error) {
      report.errors.push(`claim: ${error.message}`);
      break;
    }
    const jobs = (data ?? []) as Job[];
    if (!jobs.length) break;
    for (const job of jobs) {
      if (halt || Date.now() + WORST_JOB_MS >= deadline) {
        // not started: hand it back without spending an attempt
        await db.from("hubspot_sync").update({ leased_at: null, attempts: job.attempts - 1 }).eq("id", job.id);
        continue;
      }
      try {
        const [{ data: ev }, { data: lead }] = await Promise.all([
          db.from("events").select("id, type, lead_id, campaign_id, sender_id, user_id, payload, created_at").eq("id", job.event_id).maybeSingle(),
          db.from("leads").select("id, full_name, first_name, last_name, title, email, linkedin_url, hubspot_id, hubspot_deal_id, company:companies(name)").eq("id", job.lead_id!).maybeSingle(),
        ]);
        if (!ev || !lead) {
          await db.from("hubspot_sync").update({ status: "skipped", error: "Lead or event no longer exists", done_at: new Date().toISOString() }).eq("id", job.id);
          report.skipped++;
          continue;
        }
        const result = await syncEvent(db, ev as Event, lead as unknown as Lead, settings, job.attempts > 1);
        const skipped = typeof result.skipped === "string";
        await db
          .from("hubspot_sync")
          .update({ status: skipped ? "skipped" : "done", result, error: skipped ? (result.skipped as string) : null, leased_at: null, done_at: new Date().toISOString() })
          .eq("id", job.id);
        if (skipped) report.skipped++;
        else report.done++;
      } catch (err) {
        const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        report.errors.push(`job ${job.id}: ${message}`);
        if (retryable(err) && job.attempts < MAX_ATTEMPTS) {
          const wait = BACKOFF_MIN[Math.min(job.attempts - 1, BACKOFF_MIN.length - 1)];
          await db
            .from("hubspot_sync")
            .update({ error: message, leased_at: null, next_attempt_at: new Date(Date.now() + wait * 60_000).toISOString() })
            .eq("id", job.id);
          report.retried++;
        } else {
          await db.from("hubspot_sync").update({ status: "failed", error: message, leased_at: null, done_at: new Date().toISOString() }).eq("id", job.id);
          report.failed++;
        }
        // a rate limit or outage affects every job: stop this run
        if (err instanceof HubspotError && (err.status === 429 || err.status >= 500 || err.status === 401)) halt = true;
      }
    }
  }
  return report;
}
