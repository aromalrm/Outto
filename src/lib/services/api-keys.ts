import "server-only";
import { createClient } from "@/lib/supabase/server";

export type ApiKeyRow = { id: string; name: string; prefix: string; created_at: string; last_used_at: string | null; owner: string | null; mine: boolean };

/** Live keys: your own, plus everyone's for an admin (RLS decides). */
export async function listApiKeys(meId: string): Promise<ApiKeyRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("api_keys")
    .select("id, name, prefix, created_at, last_used_at, user_id, user:users(full_name, email)")
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((k) => {
    const u = k.user as unknown as { full_name: string | null; email: string } | null;
    return { id: k.id, name: k.name, prefix: k.prefix, created_at: k.created_at, last_used_at: k.last_used_at, owner: u?.full_name ?? u?.email ?? null, mine: k.user_id === meId };
  });
}
