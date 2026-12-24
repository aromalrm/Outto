import "server-only";
import { createClient } from "@/lib/supabase/server";

type Table = "conversations" | "drafts" | "leads" | "campaigns" | "sender_accounts";

/**
 * True when the signed-in person (or API key) can see every one of these rows: they are in the
 * current workspace. Call before service-role code acts on ids that came from the request.
 */
export async function canSee(table: Table, ids: string | string[]) {
  const list = [...new Set(Array.isArray(ids) ? ids : [ids])];
  if (!list.length) return true;
  const { data } = await (await createClient()).from(table).select("id").in("id", list);
  return (data?.length ?? 0) === list.length;
}
