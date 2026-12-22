import "server-only";
import { z } from "zod";
import { OPS } from "./ops";

/** OpenAPI 3.1 document for /api/v1, built from the operation registry. */
export function openApi(base: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPS) {
    const schema = z.toJSONSchema(op.input, { io: "input", unrepresentable: "any" }) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const pathParams = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const props = { ...(schema.properties ?? {}) };
    const parameters: unknown[] = pathParams.map((name) => ({ name, in: "path", required: true, schema: props[name] ?? { type: "string" } }));
    for (const p of pathParams) delete props[p];
    const required = (schema.required ?? []).filter((r) => !pathParams.includes(r));
    const entry: Record<string, unknown> = {
      operationId: op.name,
      summary: op.title,
      description: op.description,
      responses: {
        "200": { description: "`{ data }`" },
        "401": { description: "Missing or invalid API key" },
        "404": { description: "Not found" },
        "422": { description: "`{ error: { message, issues } }`" },
      },
    };
    if (op.method === "GET") {
      for (const [name, s] of Object.entries(props)) parameters.push({ name, in: "query", required: required.includes(name), schema: s });
    } else if (Object.keys(props).length) {
      entry.requestBody = { required: required.length > 0, content: { "application/json": { schema: { type: "object", properties: props, required } } } };
    }
    if (parameters.length) entry.parameters = parameters;
    (paths[op.path] ??= {})[op.method.toLowerCase()] = entry;
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Outto API",
      version: "1",
      description: "Every request acts as the owner of the API key. Approving and sending messages stays with people in Outto.",
    },
    servers: [{ url: `${base}/api/v1` }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "outto_sk_… from Settings → API keys" } } },
    security: [{ bearer: [] }],
    paths,
  };
}
