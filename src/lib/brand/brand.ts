import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { cacheLife, cacheTag } from "next/cache";
import { createClient as createJsClient } from "@supabase/supabase-js";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { currentActor } from "@/lib/agent/actor";
import { isAppHost } from "./host";

export type Brand = { name: string; logo: string | null; favicon: string | null; accent: string | null; custom: boolean };
type Row = { name: string | null; logo: string | null; favicon: string | null; accent: string | null };

export const OUTTO: Brand = { name: "Outto", logo: null, favicon: null, accent: null, custom: false };

const toBrand = (r: Row | null): Brand | null =>
  r && (r.name || r.logo || r.accent) ? { name: r.name || "Outto", logo: r.logo, favicon: r.favicon, accent: r.accent, custom: true } : null;

export const hostTag = (host: string) => `brand-host:${host}`;
export const orgTag = (id: string) => `brand-org:${id}`;

async function brandForHost(host: string): Promise<Brand | null> {
  "use cache";
  cacheTag(hostTag(host));
  cacheLife("hours");
  if (!env.supabaseUrl || !env.supabaseKey) return null;
  const anon = createJsClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false } });
  const { data } = await anon.rpc("branding_for_host", { p_host: host });
  return toBrand(data as Row | null);
}

async function brandForOrg(orgId: string): Promise<Brand | null> {
  "use cache";
  cacheTag(orgTag(orgId));
  cacheLife("hours");
  if (!env.supabaseServiceKey) return null;
  const { data } = await createAdminClient()
    .from("organizations")
    .select("name:brand_name, logo:brand_logo_url, favicon:brand_favicon_url, accent:brand_accent")
    .eq("id", orgId)
    .maybeSingle();
  return toBrand(data as Row | null);
}

export async function requestHost() {
  const h = await headers();
  return (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
}

/**
 * How Outto looks for this request: an organization's own domain shows that organization's
 * brand; otherwise a signed-in person sees their organization's brand, if it set one.
 */
export const currentBrand = cache(async (): Promise<Brand> => {
  if (currentActor()) return OUTTO;
  const host = await requestHost();
  if (!isAppHost(host, env.appUrl)) {
    const b = await brandForHost(host);
    if (b) return b;
  }
  if (!env.supabaseUrl) return OUTTO;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return OUTTO;
  const { data } = await supabase.from("users").select("organization_id").eq("id", user.id).maybeSingle();
  return (data?.organization_id && (await brandForOrg(data.organization_id))) || OUTTO;
});
