"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** Disconnects an app: its tokens stop working at once. Only your own (the database checks). */
export async function disconnectApp(id: string) {
  await requireUser();
  const { data } = await (await createClient()).from("oauth_grants").update({ revoked_at: new Date().toISOString() }).eq("id", id).is("revoked_at", null).select("id");
  revalidatePath("/settings");
  return data?.length ? { ok: true as const } : { ok: false as const, error: "Not found." };
}
