"use server";

import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { currentActor } from "@/lib/agent/actor";
import { env } from "@/lib/env";
import { hostTag, orgTag } from "@/lib/brand/brand";
import { isAppHost, normalizeHostname } from "@/lib/brand/host";
import { addDomain, checkDomain, removeDomain, VercelError, type DomainState } from "@/lib/brand/vercel-domains";

type Result = { ok: true } | { ok: false; error: string };

const BUCKET = "branding";
const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico" };
const MAX_BYTES = 1024 * 1024;

async function adminOrg() {
  const me = await requireUser();
  if (currentActor()) return { error: "Branding is managed in Outto, not over the API." } as const;
  if (me.role !== "admin" || !me.organization_id) return { error: "Only admins can change branding." } as const;
  if (!env.supabaseServiceKey) return { error: "Add SUPABASE_SECRET_KEY first." } as const;
  return { me, org: me.organization_id } as const;
}

/** Drops cached branding everywhere it shows: the organization and each of its domains. */
async function refresh(org: string) {
  updateTag(orgTag(org));
  const { data } = await createAdminClient().from("custom_domains").select("hostname").eq("organization_id", org);
  for (const d of data ?? []) updateTag(hostTag(d.hostname));
  revalidatePath("/", "layout");
}

export async function saveBranding(input: { name: string; accent: string }): Promise<Result> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const v = z
    .object({
      name: z.string().trim().max(60),
      accent: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #1D4ED8.")]),
    })
    .safeParse(input);
  if (!v.success) return { ok: false, error: v.error.issues[0].message };
  const { error } = await (await createClient())
    .from("organizations")
    .update({ brand_name: v.data.name || null, brand_accent: v.data.accent ? v.data.accent.toLowerCase() : null })
    .eq("id", a.org);
  if (error) return { ok: false, error: error.message };
  await refresh(a.org);
  return { ok: true };
}

const column = { logo: "brand_logo_url", favicon: "brand_favicon_url" } as const;

/** Uploads a logo or favicon to the public branding bucket and points the organization at it. */
export async function uploadBrandImage(form: FormData): Promise<Result> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const kind = z.enum(["logo", "favicon"]).safeParse(form.get("kind"));
  const file = form.get("file");
  if (!kind.success || !(file instanceof File)) return { ok: false, error: "Pick an image." };
  const ext = IMAGE_TYPES[file.type];
  // no SVG: it can carry scripts
  if (!ext) return { ok: false, error: "Use a PNG, JPEG, WebP or ICO image." };
  if (file.size > MAX_BYTES) return { ok: false, error: "Keep the image under 1 MB." };

  const db = createAdminClient();
  const path = `${a.org}/${kind.data}-${Date.now()}.${ext}`;
  const { error: upErr } = await db.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (upErr) return { ok: false, error: upErr.message };
  const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

  const { data: before } = await db.from("organizations").select(column[kind.data]).eq("id", a.org).single();
  const { error } = await db.from("organizations").update({ [column[kind.data]]: url }).eq("id", a.org);
  if (error) {
    await db.storage.from(BUCKET).remove([path]);
    return { ok: false, error: error.message };
  }
  await removeStored((before as Record<string, string | null> | null)?.[column[kind.data]] ?? null);
  await refresh(a.org);
  return { ok: true };
}

export async function clearBrandImage(input: { kind: "logo" | "favicon" }): Promise<Result> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const kind = z.enum(["logo", "favicon"]).parse(input.kind);
  const db = createAdminClient();
  const { data: before } = await db.from("organizations").select(column[kind]).eq("id", a.org).single();
  await db.from("organizations").update({ [column[kind]]: null }).eq("id", a.org);
  await removeStored((before as Record<string, string | null> | null)?.[column[kind]] ?? null);
  await refresh(a.org);
  return { ok: true };
}

async function removeStored(url: string | null) {
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  const i = url?.indexOf(marker) ?? -1;
  if (url && i >= 0) await createAdminClient().storage.from(BUCKET).remove([decodeURIComponent(url.slice(i + marker.length))]);
}

// ---------------------------------------------------------------- custom domains

const live = (s: DomainState) => s.verified && !s.misconfigured;

function vercelMessage(err: unknown) {
  if (err instanceof VercelError) return err.message;
  return "Vercel didn't answer. Try again in a minute.";
}

async function save(hostname: string, org: string, s: DomainState) {
  const status = live(s) ? "active" : "pending";
  await createAdminClient()
    .from("custom_domains")
    .upsert({ hostname, organization_id: org, status, dns: s.records, detail: null, checked_at: new Date().toISOString() });
  updateTag(hostTag(hostname));
  revalidatePath("/settings");
  return status;
}

export async function addCustomDomain(input: { hostname: string }): Promise<Result & { status?: string }> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const host = normalizeHostname(String(input.hostname ?? ""));
  if (!host) return { ok: false, error: "Enter a domain like app.youragency.com." };
  if (isAppHost(host, env.appUrl)) return { ok: false, error: "That's one of Outto's own addresses." };
  const db = createAdminClient();
  const { data: taken } = await db.from("custom_domains").select("organization_id").eq("hostname", host).maybeSingle();
  if (taken && taken.organization_id !== a.org) return { ok: false, error: "That domain is already in use." };
  try {
    return { ok: true, status: await save(host, a.org, await addDomain(host)) };
  } catch (err) {
    return { ok: false, error: vercelMessage(err) };
  }
}

export async function checkCustomDomain(input: { hostname: string }): Promise<Result & { status?: string }> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const host = normalizeHostname(String(input.hostname ?? ""));
  const db = createAdminClient();
  const { data: row } = host ? await db.from("custom_domains").select("hostname").eq("hostname", host).eq("organization_id", a.org).maybeSingle() : { data: null };
  if (!row) return { ok: false, error: "Domain not found." };
  try {
    return { ok: true, status: await save(row.hostname, a.org, await checkDomain(row.hostname)) };
  } catch (err) {
    await db.from("custom_domains").update({ status: "error", detail: vercelMessage(err), checked_at: new Date().toISOString() }).eq("hostname", row.hostname);
    updateTag(hostTag(row.hostname));
    revalidatePath("/settings");
    return { ok: false, error: vercelMessage(err) };
  }
}

export async function removeCustomDomain(input: { hostname: string }): Promise<Result> {
  const a = await adminOrg();
  if ("error" in a) return { ok: false, error: a.error! };
  const host = normalizeHostname(String(input.hostname ?? ""));
  const db = createAdminClient();
  const { data: row } = host ? await db.from("custom_domains").select("hostname").eq("hostname", host).eq("organization_id", a.org).maybeSingle() : { data: null };
  if (!row) return { ok: false, error: "Domain not found." };
  try {
    await removeDomain(row.hostname);
  } catch (err) {
    return { ok: false, error: vercelMessage(err) };
  }
  await db.from("custom_domains").delete().eq("hostname", row.hostname);
  updateTag(hostTag(row.hostname));
  revalidatePath("/settings");
  return { ok: true };
}
