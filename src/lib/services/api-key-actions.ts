"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { currentActor } from "@/lib/agent/actor";
import { newKey } from "@/lib/agent/keys";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Makes an API key for the signed-in person. The key is returned once and never stored. */
export async function createApiKey(input: { name: string }): Promise<Result<{ key: string }>> {
  if (currentActor()) return { ok: false, error: "API keys are made in Settings, not over the API." };
  const me = await requireUser();
  const name = z.string().trim().min(1).max(80).safeParse(input.name);
  if (!name.success) return { ok: false, error: "Give the key a name (up to 80 characters)." };
  const k = newKey();
  const supabase = await createClient();
  const { error } = await supabase.from("api_keys").insert({ user_id: me.id, name: name.data, prefix: k.prefix, key_hash: k.hash });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings");
  return { ok: true, key: k.key };
}

export async function revokeApiKey(input: { id: string }): Promise<Result> {
  if (currentActor()) return { ok: false, error: "API keys are revoked in Settings." };
  await requireUser();
  if (!z.uuid().safeParse(input.id).success) return { ok: false, error: "Invalid key" };
  const supabase = await createClient();
  // RLS: your own keys, or anyone's for an admin
  const { data, error } = await supabase.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", input.id).is("revoked_at", null).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "Key not found or already revoked." };
  revalidatePath("/settings");
  return { ok: true };
}
