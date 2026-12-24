import "server-only";
import { createClient } from "@/lib/supabase/server";

export type ClaySubroutine = { id: string; name: string; description: string | null };
export type ClayRun = { id: string; subroutine_name: string; leads: number; sent: number; failed: number; received: number; error: string | null; created_at: string };

export async function listClaySubroutines(): Promise<ClaySubroutine[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("clay_subroutines").select("id, name, description").order("name");
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function recentClayRuns(limit = 10): Promise<ClayRun[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("clay_runs")
    .select("id, subroutine_name, lead_ids, sent, failed, received, error, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map(({ lead_ids, ...r }) => ({ ...r, leads: (lead_ids as string[]).length }));
}
