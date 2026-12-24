import "server-only";
import { z } from "zod";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Actor } from "./actor";
import { OPS, opByName } from "./ops";
import { runOp } from "./run";

const INSTRUCTIONS = `Outto is the team's outbound tool: leads, campaigns (LinkedIn + email sequences), AI drafts, a unified inbox, HubSpot sync and analytics.
You act as the person who owns this API key. Reads cover the whole workspace.
You can add and enrich leads, build and launch campaigns, rewrite or discard drafts, draft replies and label conversations.
You cannot approve or send any message: every message is approved by a person in Outto. When drafts are ready, tell the user to review them in Outto's Approvals or Inbox.`;

const DESTRUCTIVE = new Set(["discard_draft", "pause_campaign", "add_suppressions"]);

const tools = OPS.map((op) => {
  const schema = z.toJSONSchema(op.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: op.name,
    title: op.title,
    description: op.description,
    inputSchema: { ...schema, type: "object" as const },
    annotations: { title: op.title, readOnlyHint: op.readOnly, destructiveHint: DESTRUCTIVE.has(op.name), openWorldHint: false },
  };
});

/** A fresh MCP server for one request, acting as the key's owner. */
export function mcpServer(actor: Actor) {
  const server = new Server({ name: "outto", title: "Outto", version: "1.0.0" }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const op = opByName.get(req.params.name);
    if (!op) return { isError: true, content: [{ type: "text" as const, text: `Unknown tool: ${req.params.name}` }] };
    const r = await runOp(op, req.params.arguments ?? {}, actor);
    if (!r.ok) {
      const issues = r.issues?.map((i) => `- ${i.path || "input"}: ${i.message}`).join("\n");
      return { isError: true, content: [{ type: "text" as const, text: issues ? `${r.error}\n${issues}` : r.error }] };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(r.data, null, 1) }] };
  });
  return server;
}
