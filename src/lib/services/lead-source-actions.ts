"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { unipileConfigured } from "@/lib/env";
import { UnipileError, searchLinkedinParameters, searchLinkedinPeople } from "@/lib/unipile";
import { SEARCH_DAILY, searchItemToLead, senderSupports, type SearchItem } from "@/lib/leads/linkedin-search";
import { buildSearchParams, describe, isEmpty, parameterType, HEADCOUNT, SENIORITY, type FindFilters, type Picked } from "@/lib/leads/find-leads";
import { parsePostUrl } from "@/lib/leads/engagers";
import {
  FOLLOW_DAYS,
  loadSender,
  logPage,
  pullEngagersPage,
  pullNetworkPage,
  resolvePost,
  usedToday,
  type EngagersSource,
  type NetworkSource,
  type SourcePage,
} from "@/lib/leads/sources";
import type { SearchSource } from "./linkedin-import-actions";

type Api = "classic" | "sales_navigator";
const NOT_CONFIGURED = "Unipile isn't configured yet. Add UNIPILE_DSN and UNIPILE_API_KEY.";

const picked = z.array(z.object({ id: z.string().min(1).max(80), name: z.string().max(200) })).max(10);
const FiltersSchema = z.object({
  keywords: z.string().max(200).optional(),
  title: z.string().max(200).optional(),
  locations: picked.optional(),
  industries: picked.optional(),
  network: z.array(z.union([z.literal(1), z.literal(2), z.literal(3)])).max(3).optional(),
  seniority: z.array(z.enum(Object.keys(SENIORITY) as [keyof typeof SENIORITY, ...(keyof typeof SENIORITY)[]])).max(10).optional(),
  headcount: z.array(z.enum(Object.keys(HEADCOUNT) as [keyof typeof HEADCOUNT, ...(keyof typeof HEADCOUNT)[]])).max(8).optional(),
  postedRecently: z.boolean().optional(),
  changedJobs: z.boolean().optional(),
});

/** A connected LinkedIn account this person can search with, or why not. */
async function usableSender(senderIdRaw: string, api?: Api) {
  const senderId = z.uuid().parse(senderIdRaw);
  const sender = await loadSender(await createClient(), senderId);
  if (!sender || sender.channel !== "linkedin") return { error: "Pick a connected LinkedIn account." } as const;
  if (sender.status !== "ok" || !sender.unipile_account_id) return { error: `${sender.display_name ?? "That account"} needs attention first.` } as const;
  if (api && !senderSupports(sender.provider, api)) return { error: `${sender.display_name ?? "That account"} doesn't have Sales Navigator.` } as const;
  return { sender: { ...sender, unipile_account_id: sender.unipile_account_id } } as const;
}

type Started = { listId?: string; error?: string };

async function newList(name: string, source: Record<string, unknown>, userId: string): Promise<Started> {
  const supabase = await createClient();
  const n = z.string().trim().min(1).max(80).safeParse(name);
  if (!n.success) return { error: "Give the list a name." };
  const { data, error } = await supabase.from("lead_lists").insert({ name: n.data, created_by: userId, source }).select("id").single();
  if (error) return { error: error.message };
  revalidatePath("/leads");
  return { listId: data.id as string };
}

// ------------------------------------------------------------------ Find Leads

/** Filter lookups an account may make per hour: each one is a request made as the member. */
const LOOKUPS_PER_HOUR = 60;

/** Type-ahead for the filters LinkedIn takes as ids: locations and industries. */
export async function findFilterOptions(input: { senderId: string; api: Api; field: "location" | "industry"; q: string }): Promise<Picked[]> {
  await requireUser();
  if (!unipileConfigured) return [];
  const q = z.string().trim().min(2).max(60).safeParse(input.q);
  if (!q.success) return [];
  const api = z.enum(["classic", "sales_navigator"]).parse(input.api);
  const s = await usableSender(input.senderId);
  if ("error" in s) return [];
  const { type, service } = parameterType(api, z.enum(["location", "industry"]).parse(input.field));
  const admin = createAdminClient();
  const { count } = await admin
    .from("events")
    .select("id", { count: "exact", head: true })
    .eq("type", "linkedin.lookup")
    .eq("sender_id", s.sender.id)
    .gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) >= LOOKUPS_PER_HOUR) return [];
  await admin.from("events").insert({ type: "linkedin.lookup", sender_id: s.sender.id, payload: { field: input.field } });
  try {
    const res = await searchLinkedinParameters({ accountId: s.sender.unipile_account_id, type, keywords: q.data, service, limit: 8 });
    return (res.items ?? []).map((p) => ({ id: String(p.id), name: p.title ?? p.name ?? String(p.id) }));
  } catch {
    return [];
  }
}

export type Preview = { ok: true; total: number | null; people: { name: string; title: string | null; location: string | null }[] } | { ok: false; error: string };

/** The first few people a search finds, and how many in all, before anything is imported. */
export async function previewFindLeads(input: { senderId: string; api: Api; filters: FindFilters }): Promise<Preview> {
  const user = await requireUser();
  if (!unipileConfigured) return { ok: false, error: NOT_CONFIGURED };
  const api = z.enum(["classic", "sales_navigator"]).parse(input.api);
  const filters = FiltersSchema.parse(input.filters) as FindFilters;
  if (isEmpty(filters)) return { ok: false, error: "Add a title, keyword, location or another filter first." };
  const s = await usableSender(input.senderId, api);
  if ("error" in s) return { ok: false, error: s.error! };
  const db = await createClient();
  if ((await usedToday(db, s.sender.id)) >= SEARCH_DAILY[api]) return { ok: false, error: "This account has used today's search allowance. Try tomorrow or another account." };
  try {
    const res = await searchLinkedinPeople<SearchItem>({ accountId: s.sender.unipile_account_id, api, params: buildSearchParams(api, filters), limit: 10 });
    await logPage(s.sender.id, user.id, "preview", res.items?.length ?? 0);
    return {
      ok: true,
      total: res.paging?.total_count ?? null,
      people: (res.items ?? [])
        .map(searchItemToLead)
        .filter((l) => l !== null)
        .map((l) => ({ name: l.full_name ?? "LinkedIn member", title: l.title, location: l.location })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof UnipileError ? e.message : "LinkedIn search failed." };
  }
}

/** Saves the search on a new list; the browser then pulls it page by page with importLinkedinPage. */
export async function startFindLeads(input: { senderId: string; api: Api; filters: FindFilters; max: number; name?: string }): Promise<Started> {
  const user = await requireUser();
  if (!unipileConfigured) return { error: NOT_CONFIGURED };
  const api = z.enum(["classic", "sales_navigator"]).parse(input.api);
  const filters = FiltersSchema.parse(input.filters) as FindFilters;
  if (isEmpty(filters)) return { error: "Add a title, keyword, location or another filter first." };
  const max = z.number().int().min(10).max(2500).parse(input.max);
  const s = await usableSender(input.senderId, api);
  if ("error" in s) return { error: s.error };
  const source: SearchSource & { filters: FindFilters } = {
    type: "find_leads",
    api,
    params: buildSearchParams(api, filters),
    filters,
    label: describe(filters),
    sender_id: s.sender.id,
    status: "importing",
    max,
    imported: 0,
    total: null,
    cursor: null,
    error: null,
  };
  return newList(input.name?.trim() || describe(filters), source, user.id);
}

// ------------------------------------------------------------------ post engagers

/** Checks the post and saves the import on a new list; the browser then calls importEngagersPage. */
export async function startEngagers(input: {
  senderId: string;
  url: string;
  reactions: boolean;
  comments: boolean;
  follow: boolean;
  name?: string;
}): Promise<{ listId?: string; error?: string; counts?: { reactions: number | null; comments: number | null } }> {
  const user = await requireUser();
  if (!unipileConfigured) return { error: NOT_CONFIGURED };
  const postId = parsePostUrl(z.string().max(2000).parse(input.url));
  if (!postId) return { error: "Paste the link to a LinkedIn post (use “Copy link to post” on the post)." };
  if (!input.reactions && !input.comments) return { error: "Pick reactions, comments or both." };
  const s = await usableSender(input.senderId);
  if ("error" in s) return { error: s.error };
  let post;
  try {
    post = await resolvePost(s.sender.unipile_account_id, postId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "LinkedIn didn't return that post." };
  }
  const source: EngagersSource = {
    type: "post_engagers",
    url: input.url.trim().slice(0, 500),
    post_id: postId,
    social_id: post.socialId,
    sender_id: s.sender.id,
    reactions: !!input.reactions,
    comments: !!input.comments,
    follow: !!input.follow,
    follow_until: input.follow ? new Date(Date.now() + FOLLOW_DAYS * 86_400_000).toISOString() : null,
    phase: input.reactions ? "reactions" : "comments",
    cursor: null,
    status: "importing",
    imported: 0,
    total: (input.reactions ? (post.reactions ?? 0) : 0) + (input.comments ? (post.comments ?? 0) : 0) || null,
    error: null,
  };
  const out = await newList(input.name?.trim() || "Post engagers", source, user.id);
  return { ...out, counts: { reactions: post.reactions, comments: post.comments } };
}

export async function importEngagersPage(listIdRaw: string): Promise<SourcePage> {
  const user = await requireUser();
  const out = await pullEngagersPage(await createClient(), z.uuid().parse(listIdRaw), user.id);
  if (out.status !== "importing") revalidatePath("/leads");
  return out;
}

/** Stops (or restarts, for another 30 days) importing a post's new engagers every hour. */
export async function setFollow(listIdRaw: string, follow: boolean) {
  await requireUser();
  const listId = z.uuid().parse(listIdRaw);
  const db = await createClient();
  const { data } = await db.from("lead_lists").select("source").eq("id", listId).maybeSingle();
  const src = data?.source as EngagersSource | null;
  if (src?.type !== "post_engagers") return { error: "This list isn't a post import." };
  const { error } = await db
    .from("lead_lists")
    .update({ source: { ...src, follow, follow_until: follow ? new Date(Date.now() + FOLLOW_DAYS * 86_400_000).toISOString() : src.follow_until } })
    .eq("id", listId);
  if (error) return { error: error.message };
  revalidatePath("/leads");
  return {};
}

// ------------------------------------------------------------------ my network

export async function startNetwork(input: { senderId: string; max: number; name?: string }): Promise<Started> {
  const user = await requireUser();
  if (!unipileConfigured) return { error: NOT_CONFIGURED };
  const max = z.number().int().min(10).max(5000).parse(input.max);
  const s = await usableSender(input.senderId);
  if ("error" in s) return { error: s.error };
  const source: NetworkSource = { type: "network", sender_id: s.sender.id, max, cursor: null, status: "importing", imported: 0, error: null };
  return newList(input.name?.trim() || `${s.sender.display_name ?? "My"} network`, source, user.id);
}

export async function importNetworkPage(listIdRaw: string): Promise<SourcePage> {
  const user = await requireUser();
  const out = await pullNetworkPage(await createClient(), z.uuid().parse(listIdRaw), user.id);
  if (out.status !== "importing") revalidatePath("/leads");
  return out;
}

// ------------------------------------------------------------------ import review

/** Adds people waiting in a list's review queue to the list, or leaves them out. No ids: everyone. */
export async function resolveReview(input: { listId: string; leadIds?: string[]; add: boolean }) {
  await requireUser();
  const listId = z.uuid().parse(input.listId);
  const ids = input.leadIds ? z.array(z.uuid()).max(500).parse(input.leadIds) : null;
  const { data, error } = await (await createClient()).rpc("resolve_list_review", { p_list: listId, p_leads: ids, p_add: !!input.add });
  if (error) return { error: error.message };
  revalidatePath("/leads");
  return { resolved: Number(data ?? 0) };
}
