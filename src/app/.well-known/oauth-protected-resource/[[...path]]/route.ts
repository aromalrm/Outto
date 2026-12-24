import { protectedResourceMetadata } from "@/lib/oauth/core";
import { originFrom } from "@/lib/oauth/server";
import { json, preflight } from "@/lib/oauth/http";

/** RFC 9728: tells MCP clients which authorization server issues tokens for /api/mcp. */
export function GET(req: Request) {
  return json(protectedResourceMetadata(originFrom(req.headers)), 200, { "Cache-Control": "public, max-age=3600" });
}
export const OPTIONS = preflight;
