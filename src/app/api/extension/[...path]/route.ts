import { z } from "zod";
import { authenticate } from "@/lib/agent/auth";
import { runAs, type Actor } from "@/lib/agent/actor";
import { createClient } from "@/lib/supabase/server";
import { unipileConfigured } from "@/lib/env";
import { checkpointHelp, connectWithCookies, continueCookieConnect, seatBlocker, type CookieConnect } from "@/lib/services/senders";
import { ensureList, finishImport, importBatch } from "@/lib/services/import-actions";
import { PageProfile, profilesToLeads } from "@/lib/extension/profiles";

/**
 * The browser extension's API: kept apart from /api/v1 and the MCP tools so LinkedIn session
 * cookies only ever come from the extension, never from an AI client.
 * Auth: the extension's OAuth access token (or an API key).
 */
export const maxDuration = 120;

type Ctx = { params: Promise<{ path: string[] }> };
// bearer tokens only, no cookies: any origin may call it (the extension's origin is its own id)
const CORS = { "Access-Control-Allow-Origin": "*" };
const fail = (status: number, message: string) => Response.json({ error: { message } }, { status, headers: CORS });

const Cookies = z.object({
  li_at: z.string().min(20).max(2000),
  li_a: z.string().max(2000).nullish(),
  user_agent: z.string().min(10).max(500),
  public_identifier: z.string().max(200).nullish(),
  sender_id: z.uuid().optional(),
});
const Continue = z.object({ request_id: z.uuid(), code: z.string().trim().max(20).optional() });
const Leads = z.object({
  list_id: z.uuid().optional(),
  list_name: z.string().trim().min(1).max(80).optional(),
  page_url: z.string().max(2000).nullish(),
  profiles: z.array(PageProfile).min(1).max(250),
});

function connectReply(r: CookieConnect) {
  if (r.status === "checkpoint") return Response.json({ data: { ...r, help: checkpointHelp(r.type) } }, { headers: CORS });
  if (r.status === "failed") return fail(422, r.error);
  return Response.json({ data: r }, { headers: CORS });
}

async function me(actor: Actor) {
  const supabase = await createClient();
  const [{ data: ws }, { data: senders }, { data: lists }] = await Promise.all([
    supabase.from("workspaces").select("name").eq("id", actor.workspaceId).maybeSingle(),
    supabase.from("sender_accounts").select("id, display_name, handle, provider, status, owner_user_id").eq("channel", "linkedin").neq("status", "disconnected").order("created_at"),
    supabase.from("lead_lists").select("id, name").order("created_at", { ascending: false }).limit(50),
  ]);
  return {
    user: { name: actor.user.full_name ?? actor.user.email },
    workspace: { id: actor.workspaceId, name: ws?.name ?? "Workspace" },
    senders: (senders ?? []).map((s) => ({ id: s.id, name: s.display_name ?? s.handle, handle: s.handle, provider: s.provider, status: s.status, mine: s.owner_user_id === actor.user.id })),
    lists: lists ?? [],
    can_connect: unipileConfigured ? ((await seatBlocker(actor.workspaceId)) ?? true) : "Unipile isn't configured on this Outto.",
  };
}

async function route(path: string, method: string, body: unknown, actor: Actor): Promise<Response> {
  if (method === "GET" && path === "me") return Response.json({ data: await me(actor) }, { headers: CORS });
  if (method !== "POST") return fail(405, "Use POST.");

  if (path === "connect") {
    if (!unipileConfigured) return fail(503, "Unipile isn't configured on this Outto.");
    const v = Cookies.safeParse(body);
    if (!v.success) return fail(422, "Sign in to LinkedIn in this browser first.");
    return connectReply(
      await connectWithCookies({
        userId: actor.user.id,
        workspaceId: actor.workspaceId,
        cookies: { liAt: v.data.li_at, liA: v.data.li_a, userAgent: v.data.user_agent },
        senderId: v.data.sender_id,
        publicIdentifier: v.data.public_identifier,
      }),
    );
  }
  if (path === "connect/continue") {
    const v = Continue.safeParse(body);
    if (!v.success) return fail(422, "Enter the code from LinkedIn.");
    return connectReply(await continueCookieConnect({ requestId: v.data.request_id, code: v.data.code || undefined }));
  }
  if (path === "leads") {
    const v = Leads.safeParse(body);
    if (!v.success) return fail(422, "Nothing to add.");
    if (!v.data.list_id && !v.data.list_name) return fail(422, "Pick a list or name a new one.");
    const rows = profilesToLeads(v.data.profiles, v.data.page_url);
    if (!rows.length) return fail(422, "No LinkedIn profiles found on this page.");
    const listId = await ensureList({ listId: v.data.list_id, name: v.data.list_name, source: { type: "extension" } });
    const result = await importBatch(listId, rows, "extension");
    await finishImport(listId, result);
    return Response.json({ data: { list_id: listId, ...result } }, { headers: CORS });
  }
  return fail(404, "No such endpoint.");
}

async function handle(req: Request, ctx: Ctx) {
  const path = (await ctx.params).path.join("/");
  const auth = await authenticate(req);
  if ("error" in auth) return fail(auth.status, auth.error);
  let body: unknown = null;
  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 200_000) return fail(413, "Too much at once.");
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return fail(400, "The body isn't valid JSON.");
    }
  }
  try {
    return await runAs(auth.actor, () => route(path, req.method, body, auth.actor));
  } catch (err) {
    if (err instanceof z.ZodError) return fail(422, "The input isn't valid.");
    console.error("extension api", path, err instanceof Error ? err.message : err);
    return fail(500, "Something went wrong in Outto. Try again.");
  }
}

export const GET = handle;
export const POST = handle;
export const OPTIONS = () =>
  new Response(null, { status: 204, headers: { ...CORS, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400" } });
