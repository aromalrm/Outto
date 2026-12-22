import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticate } from "@/lib/agent/auth";
import { mcpServer } from "@/lib/agent/mcp";

// some tools call Claude or HubSpot
export const maxDuration = 300;

/** Stateless MCP over Streamable HTTP. Auth: `Authorization: Bearer outto_sk_…`. */
async function handle(req: Request) {
  const auth = await authenticate(req);
  if ("error" in auth) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: auth.error }, id: null },
      { status: auth.status, headers: auth.status === 401 ? { "WWW-Authenticate": 'Bearer realm="outto"' } : undefined },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = mcpServer(auth.actor);
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // stateless: nothing outlives the request
    void server.close();
  }
}

export const POST = handle;
// no server-initiated streams in stateless mode
export const GET = () => Response.json({ jsonrpc: "2.0", error: { code: -32000, message: "Use POST." }, id: null }, { status: 405, headers: { Allow: "POST" } });
export const DELETE = GET;
