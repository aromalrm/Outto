import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { env } from "@/lib/env";
import { DRAFT_SYSTEM } from "./context";

/** Spec: mid-tier Claude writes first-touch drafts; the top model writes inbox replies (phase 4). */
export const DRAFT_MODEL = "claude-sonnet-5-6";

const DraftOutput = z.object({
  subject: z.string().nullable().describe("Email subject line, or null for LinkedIn steps"),
  body: z.string().describe("The message, plain text"),
  rationale: z.string().describe("One sentence for the reviewer: what you referenced and why"),
});
export type DraftOutput = z.infer<typeof DraftOutput>;

export class DraftGenerationError extends Error {
  constructor(
    message: string,
    /** false when sending the same request again won't help (refusal, bad key) */
    public retryable: boolean,
  ) {
    super(message);
  }
}

let client: Anthropic | null = null;
function anthropic() {
  if (!env.anthropicApiKey) throw new DraftGenerationError("ANTHROPIC_API_KEY is not set", false);
  // a draft is a short reply: 45s per attempt and one retry keeps a draft (at most two calls) inside the 300s function limit
  client ??= new Anthropic({ apiKey: env.anthropicApiKey, timeout: 45_000, maxRetries: 1 });
  return client;
}

/** One draft from the assembled prompt. Throws DraftGenerationError on anything unusable. */
export async function generateDraft(prompt: string): Promise<DraftOutput & { model: string; usage: { input: number; output: number } }> {
  let res;
  try {
    res = await anthropic().beta.messages.parse({
      model: DRAFT_MODEL,
      max_tokens: 8000,
      // a decline on the draft model is retried on a suitable model inside the same call
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: betaZodOutputFormat(DraftOutput) },
      system: DRAFT_SYSTEM,
      messages: [{ role: "user", content: prompt }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      throw new DraftGenerationError(`Claude rejected the API key: ${err.message}`, false);
    }
    if (err instanceof Anthropic.BadRequestError) throw new DraftGenerationError(`Claude request invalid: ${err.message}`, false);
    if (err instanceof Anthropic.APIError) throw new DraftGenerationError(`Claude API error ${err.status}: ${err.message}`, true);
    // parse() throws on JSON cut short
    throw new DraftGenerationError(`Claude output unreadable: ${err instanceof Error ? err.message : err}`, true);
  }

  if (res.stop_reason === "refusal") {
    throw new DraftGenerationError(`Claude declined to write this message${res.stop_details?.category ? ` (${res.stop_details.category})` : ""}`, false);
  }
  if (res.stop_reason !== "end_turn" || !res.parsed_output) {
    throw new DraftGenerationError(`Claude stopped early (${res.stop_reason})`, true);
  }
  const out = res.parsed_output;
  return {
    subject: out.subject?.trim() || null,
    body: out.body.trim(),
    rationale: out.rationale.trim(),
    model: res.model,
    usage: { input: res.usage.input_tokens, output: res.usage.output_tokens },
  };
}
