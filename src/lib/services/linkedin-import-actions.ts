"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { UnipileError, searchLinkedinPeople } from "@/lib/unipile";
import { unipileConfigured } from "@/lib/env";
import {
  SEARCH_DAILY,
  detectSearchApi,
  searchItemToLead,
  senderSupports,
  type SearchApi,
  type SearchItem,
} from "@/lib/leads/linkedin-search";
import type { ImportResult } from "./import-actions";

const PAGE = 50;

export type SearchSource = {
  type: "linkedin_search" | "sales_nav" | "find_leads";
  /** a pasted search URL; Find Leads stores its filters in params instead */
  url?: string;
  params?: Record<string, unknown>;
  label?: string;
  api?: SearchApi;
  sender_id?: string;
  status: "pending_import" | "importing" | "paused_daily_limit" | "done" | "failed";
  max?: number;
  imported?: number;
  total?: number | null;
  cursor?: string | null;
  error?: string | null;
};

export type PageOutcome = {
  ok: boolean;
  error?: string;
  page?: ImportResult;
  imported: number;
  max: number;
  total: number | null;
  status: SearchSource["status"];
  usedToday: number;
  cap: number;
};

async function loadSender(senderId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("sender_accounts")
    .select("id, channel, provider, status, unipile_account_id, display_name")
    .eq("id", senderId)
    .maybeSingle();
  return data;
}

async function usedToday(senderId: string) {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const supabase = await createClient();
  const { data } = await supabase
    .from("events")
    .select("payload")
    .eq("sender_id", senderId)
    .eq("type", "linkedin.search_page")
    .gte("created_at", since.toISOString());
  return (data ?? []).reduce((n, e) => n + Number((e.payload as { count?: number })?.count ?? 0), 0);
}

/** Creates the list (or picks up a queued one) and records what to pull. */
export async function startLinkedinImport(input: {
  senderId: string;
  url: string;
  max: number;
  listId?: string;
  name?: string;
}): Promise<{ listId?: string; error?: string }> {
  const user = await requireUser();
  if (!unipileConfigured) return { error: "Unipile isn't configured yet. Add UNIPILE_DSN and UNIPILE_API_KEY." };
  const senderId = z.uuid().parse(input.senderId);
  const max = z.number().int().min(10).max(2500).parse(input.max);
  const url = input.url.trim();
  const api = detectSearchApi(url);
  if (!api) return { error: "Paste a LinkedIn people search, Sales Navigator search or lead list URL." };

  const sender = await loadSender(senderId);
  if (!sender || sender.channel !== "linkedin") return { error: "Pick a connected LinkedIn account." };
  if (sender.status !== "ok") return { error: `${sender.display_name ?? "That account"} needs attention before it can search.` };
  if (!senderSupports(sender.provider, api)) {
    return { error: `${sender.display_name ?? "That account"} doesn't have ${api === "recruiter" ? "Recruiter" : "Sales Navigator"}.` };
  }

  const supabase = await createClient();
  let listId = input.listId ? z.uuid().parse(input.listId) : undefined;
  let prev: SearchSource | null = null;
  if (listId) {
    const { data } = await supabase.from("lead_lists").select("source").eq("id", listId).maybeSingle();
    prev = (data?.source as SearchSource | null) ?? null;
  } else {
    const name = z.string().trim().min(1).max(80).safeParse(input.name);
    if (!name.success) return { error: "Give the list a name." };
    const { data, error } = await supabase.from("lead_lists").insert({ name: name.data, created_by: user.id }).select("id").single();
    if (error) return { error: error.message };
    listId = data.id as string;
  }

  // resume where a previous run on the same search left off
  const resume = prev && prev.url === url && prev.status !== "done" && prev.cursor;
  const source: SearchSource = {
    type: "linkedin_search",
    url,
    api,
    sender_id: senderId,
    status: "importing",
    max,
    imported: resume ? (prev!.imported ?? 0) : 0,
    total: resume ? (prev!.total ?? null) : null,
    cursor: resume ? prev!.cursor : null,
    error: null,
  };
  const { error } = await supabase.from("lead_lists").update({ source }).eq("id", listId);
  if (error) return { error: error.message };
  revalidatePath("/leads");
  return { listId };
}

/** Pulls and imports one page of results. The browser calls this in a loop with pauses. */
export async function importLinkedinPage(listIdRaw: string): Promise<PageOutcome> {
  const user = await requireUser();
  const listId = z.uuid().parse(listIdRaw);
  const supabase = await createClient();
  const { data: list } = await supabase.from("lead_lists").select("source").eq("id", listId).maybeSingle();
  const src = list?.source as SearchSource | null;
  const empty = { imported: 0, max: 0, total: null, usedToday: 0, cap: 0 };
  if (!src?.sender_id || !src.api || (!src.url && !src.params)) return { ok: false, error: "This list has no LinkedIn search attached.", status: "failed", ...empty };

  const save = (patch: Partial<SearchSource>) =>
    supabase.from("lead_lists").update({ source: { ...src, ...patch } }).eq("id", listId);

  const sender = await loadSender(src.sender_id);
  if (!sender?.unipile_account_id || sender.status !== "ok") {
    await save({ status: "failed", error: "Sender needs attention" });
    return { ok: false, error: "The LinkedIn account needs attention. Check Senders.", status: "failed", ...empty };
  }

  const cap = SEARCH_DAILY[src.api];
  const used = await usedToday(sender.id);
  const imported = src.imported ?? 0;
  const max = src.max ?? 250;
  const limit = Math.min(PAGE, cap - used, max - imported);
  const base = { imported, max, total: src.total ?? null, usedToday: used, cap };
  if (imported >= max) {
    await save({ status: "done" });
    return { ok: true, status: "done", ...base };
  }
  if (limit <= 0) {
    await save({ status: "paused_daily_limit" });
    return { ok: true, status: "paused_daily_limit", ...base };
  }

  let res;
  try {
    res = await searchLinkedinPeople<SearchItem>({
      accountId: sender.unipile_account_id,
      api: src.api,
      url: src.url,
      params: src.url ? undefined : src.params,
      cursor: src.cursor,
      limit,
    });
  } catch (e) {
    const msg = e instanceof UnipileError ? e.message : "LinkedIn search failed.";
    await save({ status: "failed", error: msg.slice(0, 300) });
    return { ok: false, error: msg, status: "failed", ...base };
  }

  const items = res.items ?? [];
  const leads = items.map(searchItemToLead).filter((l) => l !== null);
  let page: ImportResult = { inserted: 0, updated: 0, suppressed: 0, skipped: 0, review: 0 };
  if (leads.length) {
    // people already in another list or campaign wait in the list's review queue
    const { data, error } = await supabase.rpc("import_leads", {
      p_list_id: listId,
      p_rows: leads,
      p_source: src.type === "find_leads" ? "find_leads" : "linkedin_search",
      p_review: true,
    });
    if (error) {
      await save({ status: "failed", error: error.message });
      return { ok: false, error: error.message, status: "failed", ...base };
    }
    page = data as ImportResult;
  }

  await createAdminClient()
    .from("events")
    .insert({ type: "linkedin.search_page", sender_id: sender.id, user_id: user.id, payload: { list_id: listId, count: items.length } });

  const nowImported = imported + leads.length;
  const total = res.paging?.total_count ?? src.total ?? null;
  const status: SearchSource["status"] = !res.cursor || !items.length || nowImported >= max ? "done" : "importing";
  await save({ status, cursor: res.cursor ?? null, imported: nowImported, total, error: null });
  if (status === "done") revalidatePath("/leads");

  return { ok: true, page, status, imported: nowImported, max, total, usedToday: used + items.length, cap };
}
