import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient as createJsClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { currentActor } from "@/lib/agent/actor";
import { actorClient } from "@/lib/agent/session";

function cookieClient(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(env.supabaseUrl, env.supabaseKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

export async function createClient() {
  // API and MCP requests run signed in as the key's owner, in the key's workspace, under RLS
  const actor = currentActor();
  if (actor) return actorClient(actor.accessToken, actor.workspaceId) as unknown as ReturnType<typeof cookieClient>;
  return cookieClient(await cookies());
}

/** Service-role client for webhooks and admin actions. Bypasses RLS: server only. */
export function createAdminClient() {
  return createJsClient(env.supabaseUrl, env.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
