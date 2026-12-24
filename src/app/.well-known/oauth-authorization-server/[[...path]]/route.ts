import { authServerMetadata } from "@/lib/oauth/core";
import { originFrom } from "@/lib/oauth/server";
import { json, preflight } from "@/lib/oauth/http";

/** RFC 8414 metadata, at the root and at the path-inserted form clients also try. */
export function GET(req: Request) {
  return json(authServerMetadata(originFrom(req.headers)), 200, { "Cache-Control": "public, max-age=3600" });
}
export const OPTIONS = preflight;
