"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, workspaceId } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";

const s = z.string().max(500).nullable();
const LeadInputSchema = z.object({
  full_name: s,
  first_name: s,
  last_name: s,
  title: s,
  email: z.string().max(320).nullable(),
  linkedin_url: z.string().max(500).nullable(),
  linkedin_provider_id: z.string().max(120).nullable().optional(),
  location: s,
  company_name: s,
  company_domain: z.string().max(255).nullable(),
  properties: z.record(z.string().max(80), z.string().max(2000)),
});

export type ImportResult = { inserted: number; updated: number; suppressed: number; skipped: number; review?: number };

/** Returns the id of an existing list, or creates one by name. */
export async function ensureList(input: { listId?: string; name?: string; source?: Record<string, unknown> }) {
  const user = await requireUser();
  const supabase = await createClient();
  if (input.listId) return z.uuid().parse(input.listId);
  const name = z.string().trim().min(1).max(80).parse(input.name);
  const { data, error } = await supabase
    .from("lead_lists")
    .insert({ name, created_by: user.id, source: input.source ?? { type: "csv" } })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

/** Imports one batch (max 250 rows) into a list. Called repeatedly by the client. */
export async function importBatch(listId: string, rows: unknown[], source = "csv"): Promise<ImportResult> {
  await requireUser();
  const list = z.uuid().parse(listId);
  const leads = z.array(LeadInputSchema).max(250).parse(rows);
  // server actions take any argument from the browser: only known sources
  source = z.enum(["csv", "api", "search", "manual", "extension"]).parse(source);
  const supabase = await createClient();
  // people already in another list or campaign wait in the list's review queue
  const { data, error } = await supabase.rpc("import_leads", { p_list_id: list, p_rows: leads, p_source: source, p_review: source !== "api" });
  if (error) throw new Error(error.message);
  return data as ImportResult;
}

/** Logs the finished import once and refreshes the leads page. */
export async function finishImport(listId: string, totals: ImportResult & { file?: string }) {
  const user = await requireUser();
  // events are append-only and written server-side with the service role
  const { error } = await createAdminClient()
    .from("events")
    .insert({ type: "leads.imported", workspace_id: await workspaceId(), user_id: user.id, payload: { list_id: listId, ...totals } });
  if (error) console.error("failed to log import", error.message);
  revalidatePath("/leads");
}
