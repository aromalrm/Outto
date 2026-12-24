import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticate } from "@/lib/agent/auth";
import { mcpServer } from "@/lib/agent/mcp";
import { resourceMetadataUrl } from "@/lib/oauth/core";
import { originFrom } from "@/lib/oauth/server";

// some tools call Claude or HubSpot
export const maxDuration = 300;

/**
 * Stateless MCP over Streamable HTTP. Auth: an OAuth access token (clients discover the
 * authorization server from the 401's resource_metadata), or an API key `outto_sk_…`.
 */
async function handle(req: Request) {
  const auth = await authenticate(req);
  if ("error" in auth) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: auth.error }, id: null },
      {
        status: auth.status,
        headers:
          auth.status === 401
            ? { "WWW-Authenticate": `Bearer realm="outto", resource_metadata="${resourceMetadataUrl(originFrom(req.headers))}"`, ...CORS }
            : CORS,
      },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = mcpServer(auth.actor);
  await server.connect(transport);
  try {
    const res = await transport.handleRequest(req);
    for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
    return res;
  } finally {
    // stateless: nothing outlives the request
    void server.close();
  }
}

// browser-based MCP clients
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

export const POST = handle;
export const OPTIONS = () =>
  new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id", "Access-Control-Max-Age": "86400" },
  });
// no server-initiated streams in stateless mode
export const GET = () => Response.json({ jsonrpc: "2.0", error: { code: -32000, message: "Use POST." }, id: null }, { status: 405, headers: { Allow: "POST" } });
export const DELETE = GET;
