"use server";

import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** Waiting work for the sidebar: step drafts to approve and threads that need a reply. */
export async function navCounts(): Promise<Record<string, number>> {
  await requireUser();
  const supabase = await createClient();
  const [drafts, replies] = await Promise.all([
    supabase.from("drafts").select("id", { count: "exact", head: true }).eq("kind", "step").eq("status", "awaiting_review"),
    supabase.from("conversations").select("id", { count: "exact", head: true }).eq("needs_reply", true),
  ]);
  return { "/approvals": drafts.count ?? 0, "/inbox": replies.count ?? 0 };
}
