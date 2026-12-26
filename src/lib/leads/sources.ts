import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/server";
import {
  UnipileError,
  getLinkedinPost,
  listLinkedinRelations,
  listPostComments,
  listPostReactions,
  type UnipileRelation,
} from "@/lib/unipile";
import { SEARCH_DAILY } from "./linkedin-search";
import { commentToLead, dedupeLeads, reactionToLead } from "./engagers";
import { normalizeLinkedinUrl, splitName, type LeadInput } from "./normalize";

/**
 * Lead sources other than a search: a post's likers and commenters, and the account's own
 * network. Each import pulls one page per call so the browser (or the hourly job) can pace it,
 * and every page counts against the account's daily allowance for pulling profiles.
 */

export type ImportResult = { inserted: number; updated: number; suppressed: number; skipped: number; review?: number };
export const EMPTY_RESULT: ImportResult = { inserted: 0, updated: 0, suppressed: 0, skipped: 0, review: 0 };

export type SourceStatus = "importing" | "paused_daily_limit" | "done" | "failed";

export type EngagersSource = {
  type: "post_engagers";
  url: string;
  post_id: string;
  social_id: string;
  sender_id: string;
  reactions: boolean;
  comments: boolean;
  /** keep importing new likers and commenters every hour until follow_until */
  follow: boolean;
  follow_until?: string | null;
  phase: "reactions" | "comments";
  cursor?: string | null;
  status: SourceStatus;
  imported: number;
  total?: number | null;
  last_followed_at?: string | null;
  error?: string | null;
};

export type NetworkSource = {
  type: "network";
  sender_id: string;
  max: number;
  cursor?: string | null;
  status: SourceStatus;
  imported: number;
  error?: string | null;
};

export type SourcePage = {
  ok: boolean;
  error?: string;
  page: ImportResult;
  status: SourceStatus;
  imported: number;
  total?: number | null;
  usedToday: number;
  cap: number;
};

/** Days a post keeps being followed: reactions slow to a trickle well before this. */
export const FOLLOW_DAYS = 30;
const CAP = SEARCH_DAILY.classic;

export async function usedToday(db: SupabaseClient, senderId: string) {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { data } = await db
    .from("events")
    .select("payload")
    .eq("sender_id", senderId)
    .eq("type", "linkedin.search_page")
    .gte("created_at", since.toISOString());
  return (data ?? []).reduce((n, e) => n + Number((e.payload as { count?: number })?.count ?? 0), 0);
}

/** Pages pulled count against the account's daily allowance, whoever pulled them. */
export async function logPage(senderId: string, userId: string | null, listId: string, count: number) {
  await createAdminClient().from("events").insert({ type: "linkedin.search_page", sender_id: senderId, user_id: userId, payload: { list_id: listId, count } });
}

export async function loadSender(db: SupabaseClient, senderId: string) {
  const { data } = await db
    .from("sender_accounts")
    .select("id, channel, provider, status, unipile_account_id, display_name")
    .eq("id", senderId)
    .maybeSingle();
  return data as { id: string; channel: string; provider: string | null; status: string; unipile_account_id: string | null; display_name: string | null } | null;
}

export async function importRows(db: SupabaseClient, listId: string, rows: LeadInput[], source: string): Promise<ImportResult> {
  if (!rows.length) return { ...EMPTY_RESULT };
  const { data, error } = await db.rpc("import_leads", { p_list_id: listId, p_rows: rows, p_source: source, p_review: true });
  if (error) throw new Error(error.message);
  return data as ImportResult;
}

const errMsg = (e: unknown, fallback: string) => (e instanceof UnipileError || e instanceof Error ? e.message : fallback).slice(0, 300);

/** Finds the post behind a pasted URL; its social id is what the reaction and comment lists take. */
export async function resolvePost(accountId: string, postId: string) {
  const post = await getLinkedinPost(accountId, postId);
  if (!post.social_id) throw new Error("LinkedIn didn't return that post. Check the link, and that this account can see the post.");
  return { socialId: post.social_id, reactions: post.reaction_counter ?? null, comments: post.comment_counter ?? null };
}

/** One page of a post's reactions or comments into the list. */
export async function pullEngagersPage(db: SupabaseClient, listId: string, userId: string | null): Promise<SourcePage> {
  const { data: list } = await db.from("lead_lists").select("source").eq("id", listId).maybeSingle();
  const src = list?.source as EngagersSource | null;
  const base = { page: { ...EMPTY_RESULT }, imported: src?.imported ?? 0, total: src?.total ?? null, usedToday: 0, cap: CAP };
  if (src?.type !== "post_engagers") return { ok: false, error: "This list isn't a post import.", status: "failed", ...base };
  const save = (patch: Partial<EngagersSource>) => db.from("lead_lists").update({ source: { ...src, ...patch } }).eq("id", listId);

  const sender = await loadSender(db, src.sender_id);
  if (!sender?.unipile_account_id || sender.status !== "ok") {
    await save({ status: "failed", error: "Sender needs attention" });
    return { ok: false, error: "The LinkedIn account needs attention. Check Senders.", status: "failed", ...base };
  }
  const used = await usedToday(db, sender.id);
  base.usedToday = used;
  if (used >= CAP) {
    await save({ status: "paused_daily_limit" });
    return { ok: true, status: "paused_daily_limit", ...base };
  }

  const phase = src.phase === "comments" || !src.reactions ? "comments" : "reactions";
  let rows: LeadInput[];
  let next: string | null;
  let pulled: number;
  try {
    if (phase === "reactions") {
      const res = await listPostReactions(sender.unipile_account_id, src.social_id, src.cursor, 100);
      pulled = res.items?.length ?? 0;
      rows = (res.items ?? []).map(reactionToLead).filter((l) => l !== null);
      next = res.cursor ?? null;
    } else {
      const res = await listPostComments(sender.unipile_account_id, src.social_id, src.cursor, 100);
      pulled = res.items?.length ?? 0;
      rows = (res.items ?? []).map(commentToLead).filter((l) => l !== null);
      next = res.cursor ?? null;
    }
  } catch (e) {
    const error = errMsg(e, "LinkedIn didn't return the post's engagers.");
    await save({ status: "failed", error });
    return { ok: false, error, status: "failed", ...base };
  }

  let page: ImportResult;
  try {
    page = await importRows(db, listId, dedupeLeads(rows), "post_engagers");
  } catch (e) {
    const error = errMsg(e, "Import failed.");
    await save({ status: "failed", error });
    return { ok: false, error, status: "failed", ...base };
  }
  await logPage(sender.id, userId, listId, pulled);

  const imported = src.imported + rows.length;
  // reactions first, then comments; done when the last selected list runs out
  const exhausted = !next || !pulled;
  const movesOn = exhausted && phase === "reactions" && src.comments;
  const status: SourceStatus = exhausted && !movesOn ? "done" : "importing";
  await save({ status, phase: movesOn ? "comments" : phase, cursor: movesOn || exhausted ? null : next, imported, error: null });
  return { ok: true, page, status, imported, total: src.total ?? null, usedToday: used + pulled, cap: CAP };
}

/**
 * The hourly look at a followed post: the newest pages of reactions and comments again.
 * People already imported are matched and skipped by import_leads, so only new ones are added.
 */
export async function followEngagers(db: SupabaseClient, listId: string, userId: string | null, pages = 3) {
  const { data: list } = await db.from("lead_lists").select("source").eq("id", listId).maybeSingle();
  const src = list?.source as EngagersSource | null;
  if (src?.type !== "post_engagers" || !src.follow) return { added: 0, stopped: true };
  const save = (patch: Partial<EngagersSource>) => db.from("lead_lists").update({ source: { ...src, ...patch } }).eq("id", listId);
  if (src.follow_until && new Date(src.follow_until).getTime() < Date.now()) {
    await save({ follow: false });
    return { added: 0, stopped: true };
  }
  const sender = await loadSender(db, src.sender_id);
  if (!sender?.unipile_account_id || sender.status !== "ok") return { added: 0, stopped: false };
  let used = await usedToday(db, sender.id);

  let added = 0;
  for (const kind of [src.reactions && "reactions", src.comments && "comments"].filter(Boolean) as ("reactions" | "comments")[]) {
    let cursor: string | null = null;
    for (let i = 0; i < pages && used < CAP; i++) {
      let rows: LeadInput[];
      let pulled: number;
      try {
        if (kind === "reactions") {
          const res = await listPostReactions(sender.unipile_account_id, src.social_id, cursor, 100);
          pulled = res.items?.length ?? 0;
          rows = (res.items ?? []).map(reactionToLead).filter((l) => l !== null);
          cursor = res.cursor ?? null;
        } else {
          const res = await listPostComments(sender.unipile_account_id, src.social_id, cursor, 100);
          pulled = res.items?.length ?? 0;
          rows = (res.items ?? []).map(commentToLead).filter((l) => l !== null);
          cursor = res.cursor ?? null;
        }
      } catch (e) {
        await save({ error: errMsg(e, "LinkedIn didn't return the post's engagers."), last_followed_at: new Date().toISOString() });
        return { added, stopped: false };
      }
      const r = await importRows(db, listId, dedupeLeads(rows), "post_engagers");
      await logPage(sender.id, userId, listId, pulled);
      used += pulled;
      added += r.inserted + (r.review ?? 0);
      // LinkedIn doesn't list engagers newest first (comments come "most relevant"), so a page of
      // people we already have says nothing about the next one: keep going to the page limit
      if (!cursor || !pulled) break;
    }
  }
  await save({ last_followed_at: new Date().toISOString(), imported: src.imported + added, error: null });
  return { added, stopped: false };
}

export function relationToLead(r: UnipileRelation): LeadInput | null {
  const linkedin_url =
    normalizeLinkedinUrl(r.public_profile_url) ?? (r.public_identifier ? normalizeLinkedinUrl(`https://www.linkedin.com/in/${r.public_identifier}`) : null);
  const linkedin_provider_id = r.member_id?.trim() || null;
  if (!linkedin_url && !linkedin_provider_id) return null;
  const first = r.first_name?.trim() || null;
  const last = r.last_name?.trim() || null;
  const full_name = [first, last].filter(Boolean).join(" ") || null;
  const split = splitName(full_name);
  return {
    full_name,
    first_name: first ?? split.first,
    last_name: last ?? split.last,
    title: r.headline?.replace(/\s+/g, " ").trim().slice(0, 300) || null,
    email: null,
    linkedin_url,
    linkedin_provider_id,
    location: null,
    company_name: null,
    company_domain: null,
    properties: { network_distance: "1" },
  };
}

/** One page of the account's first-degree connections, most recent first, into the list. */
export async function pullNetworkPage(db: SupabaseClient, listId: string, userId: string | null): Promise<SourcePage> {
  const { data: list } = await db.from("lead_lists").select("source").eq("id", listId).maybeSingle();
  const src = list?.source as NetworkSource | null;
  const base = { page: { ...EMPTY_RESULT }, imported: src?.imported ?? 0, total: src?.max ?? null, usedToday: 0, cap: CAP };
  if (src?.type !== "network") return { ok: false, error: "This list isn't a network import.", status: "failed", ...base };
  const save = (patch: Partial<NetworkSource>) => db.from("lead_lists").update({ source: { ...src, ...patch } }).eq("id", listId);

  const sender = await loadSender(db, src.sender_id);
  if (!sender?.unipile_account_id || sender.status !== "ok") {
    await save({ status: "failed", error: "Sender needs attention" });
    return { ok: false, error: "The LinkedIn account needs attention. Check Senders.", status: "failed", ...base };
  }
  const used = await usedToday(db, sender.id);
  base.usedToday = used;
  const limit = Math.min(100, CAP - used, src.max - src.imported);
  if (src.imported >= src.max) {
    await save({ status: "done" });
    return { ok: true, status: "done", ...base };
  }
  if (limit <= 0) {
    await save({ status: "paused_daily_limit" });
    return { ok: true, status: "paused_daily_limit", ...base };
  }

  let items: UnipileRelation[];
  let next: string | null;
  try {
    const res = await listLinkedinRelations(sender.unipile_account_id, limit, src.cursor);
    items = res.items ?? [];
    next = res.cursor ?? null;
  } catch (e) {
    const error = errMsg(e, "LinkedIn didn't return the account's connections.");
    await save({ status: "failed", error });
    return { ok: false, error, status: "failed", ...base };
  }
  const rows = items.map(relationToLead).filter((l) => l !== null);
  let page: ImportResult;
  try {
    page = await importRows(db, listId, rows, "network");
  } catch (e) {
    const error = errMsg(e, "Import failed.");
    await save({ status: "failed", error });
    return { ok: false, error, status: "failed", ...base };
  }
  await logPage(sender.id, userId, listId, items.length);
  const imported = src.imported + rows.length;
  const status: SourceStatus = !next || !items.length || imported >= src.max ? "done" : "importing";
  await save({ status, cursor: next, imported, error: null });
  return { ok: true, page, status, imported, total: src.max, usedToday: used + items.length, cap: CAP };
}
