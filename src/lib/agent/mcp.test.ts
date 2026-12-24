import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcpServer } from "./mcp";
import { OPS } from "./ops";
import { openApi } from "./openapi";

const actor = {
  keyId: "k",
  user: { id: "00000000-0000-4000-8000-000000000001", email: "a@b.co", full_name: "Ana", role: "member", timezone: "UTC", title: null, onboarding_step: null, onboarded_at: null },
} as never;

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await mcpServer(actor).connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return client;
}

describe("agent layer", () => {
  it("has unique names and REST routes, and never approves or sends", () => {
    expect(new Set(OPS.map((o) => o.name)).size).toBe(OPS.length);
    expect(new Set(OPS.map((o) => `${o.method} ${o.path}`)).size).toBe(OPS.length);
    expect(OPS.some((o) => /approve|(^|_)send(_|$)/i.test(o.name))).toBe(false);
  });

  it("lists every operation as an MCP tool with an object schema", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(OPS.map((o) => o.name).sort());
    for (const t of tools) expect(t.inputSchema.type).toBe("object");
    expect(tools.find((t) => t.name === "get_lead")?.inputSchema.required).toEqual(["lead_id"]);
    expect(client.getInstructions()).toMatch(/cannot approve or send/);
  });

  it("runs a tool as the key's owner and reports bad input", async () => {
    const client = await connect();
    const me = await client.callTool({ name: "whoami", arguments: {} });
    expect(JSON.parse((me.content as { text: string }[])[0].text)).toMatchObject({ email: "a@b.co", role: "member" });
    const bad = await client.callTool({ name: "get_lead", arguments: { lead_id: "nope" } });
    expect(bad.isError).toBe(true);
    expect((bad.content as { text: string }[])[0].text).toMatch(/lead_id/);
    const unknown = await client.callTool({ name: "send_everything", arguments: {} });
    expect(unknown.isError).toBe(true);
  });

  it("builds an OpenAPI document with path params", () => {
    const doc = openApi("https://x.test") as { paths: Record<string, Record<string, { parameters?: { name: string; in: string }[] }>> };
    expect(doc.paths["/campaigns/{campaign_id}/launch"].post.parameters).toEqual([expect.objectContaining({ name: "campaign_id", in: "path" })]);
    expect(Object.keys(doc.paths).length).toBeGreaterThan(20);
  });
});

describe("MCP over HTTP (stateless, JSON responses)", () => {
  it("initializes and calls a tool in separate requests", async () => {
    const { WebStandardStreamableHTTPServerTransport } = await import("@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js");
    const post = async (body: unknown) => {
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      const server = mcpServer(actor);
      await server.connect(transport);
      const res = await transport.handleRequest(
        new Request("http://x/api/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
          body: JSON.stringify(body),
        }),
      );
      await server.close();
      return { status: res.status, json: await res.json() };
    };
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    expect(init.status).toBe(200);
    expect(init.json.result.serverInfo.name).toBe("outto");
    const call = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "whoami", arguments: {} } });
    expect(call.status).toBe(200);
    expect(call.json.result.content[0].text).toContain("a@b.co");
  });
});
