import { authenticate } from "@/lib/agent/auth";
import { findRoute } from "@/lib/agent/match";
import { OPS } from "@/lib/agent/ops";
import { openApi } from "@/lib/agent/openapi";
import { runOp } from "@/lib/agent/run";
import { env } from "@/lib/env";

// some operations call Claude or HubSpot (rewrites, enrollment checks)
export const maxDuration = 300;

type Ctx = { params: Promise<{ path: string[] }> };

const fail = (status: number, message: string, extra?: object) => Response.json({ error: { message, ...extra } }, { status });

async function handle(req: Request, ctx: Ctx, method: "GET" | "POST") {
  const path = "/" + (await ctx.params).path.join("/");
  if (method === "GET" && path === "/openapi.json") return Response.json(openApi(env.appUrl.replace(/\/$/, "")));

  const hit = findRoute(OPS, method, path);
  if (hit === "method") return fail(405, `Use the other method for ${path}.`);
  if (!hit) return fail(404, `No such endpoint: ${method} /api/v1${path}. See /api/v1/openapi.json.`);

  const auth = await authenticate(req);
  if ("error" in auth) return fail(auth.status, auth.error);

  let input: Record<string, unknown> = {};
  if (method === "GET") {
    input = Object.fromEntries(new URL(req.url).searchParams);
  } else {
    const text = await req.text();
    if (text.trim()) {
      try {
        const body = JSON.parse(text);
        if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "Send a JSON object.");
        input = body;
      } catch {
        return fail(400, "The body isn't valid JSON.");
      }
    }
  }
  const r = await runOp(hit.route, { ...input, ...hit.params }, auth.actor);
  return r.ok ? Response.json({ data: r.data }) : fail(r.status, r.error, r.issues ? { issues: r.issues } : undefined);
}

export const GET = (req: Request, ctx: Ctx) => handle(req, ctx, "GET");
export const POST = (req: Request, ctx: Ctx) => handle(req, ctx, "POST");
