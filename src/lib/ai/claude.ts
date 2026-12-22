import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { env } from "@/lib/env";
import { DRAFT_SYSTEM } from "./context";

/** Spec: mid-tier Claude for first-touch drafts and reply sentiment, the top model for inbox reply drafts. */
export const DRAFT_MODEL = "claude-sonnet-5-6";
export const SENTIMENT_MODEL = "claude-sonnet-5-6";
export const REPLY_MODEL = "claude-opus-5-6";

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
  client ??= new Anthropic({ apiKey: env.anthropicApiKey, maxRetries: 1 });
  return client;
}

type Usage = { input: number; output: number };

/**
 * One structured call: adaptive thinking, server-side fallback on a decline, zod-validated output.
 * Throws DraftGenerationError on anything unusable, with `retryable` set.
 */
export async function structured<S extends z.ZodType>(opts: {
  model: string;
  system: string;
  prompt: string;
  schema: S;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
  /** per attempt; one retry, so the call can take about twice this */
  timeoutMs?: number;
}): Promise<{ out: z.infer<S>; model: string; usage: Usage }> {
  let res;
  try {
    res = await anthropic().beta.messages.parse(
      {
        model: opts.model,
        max_tokens: opts.maxTokens ?? 8000,
        // a decline is retried on a suitable model inside the same call
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(opts.schema) },
        system: opts.system,
        messages: [{ role: "user", content: opts.prompt }],
      },
      { timeout: opts.timeoutMs ?? 45_000 },
    );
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
    throw new DraftGenerationError(`Claude declined this request${res.stop_details?.category ? ` (${res.stop_details.category})` : ""}`, false);
  }
  if (res.stop_reason !== "end_turn" || !res.parsed_output) {
    throw new DraftGenerationError(`Claude stopped early (${res.stop_reason})`, true);
  }
  return { out: res.parsed_output as z.infer<S>, model: res.model, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
}

const DraftOutput = z.object({
  subject: z.string().nullable().describe("Email subject line, or null for LinkedIn steps"),
  body: z.string().describe("The message, plain text"),
  rationale: z.string().describe("One sentence for the reviewer: what you referenced and why"),
});
export type DraftOutput = z.infer<typeof DraftOutput>;

/** One step draft from the assembled prompt. 45s per attempt keeps a draft inside the 300s function limit. */
export async function generateDraft(prompt: string): Promise<DraftOutput & { model: string; usage: Usage }> {
  const { out, model, usage } = await structured({ model: DRAFT_MODEL, system: DRAFT_SYSTEM, prompt, schema: DraftOutput });
  return { subject: out.subject?.trim() || null, body: out.body.trim(), rationale: out.rationale.trim(), model, usage };
}
