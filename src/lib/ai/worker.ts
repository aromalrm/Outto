import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { DraftGenerationError } from "./claude";
import { generateStepDraft } from "./drafts";

export const MAX_GENERATION_ATTEMPTS = 3;

export type DraftWorkerReport = { claimed: number; written: number; retrying: number; failed: number; errors: string[] };

/** Writes pending AI drafts, a few at a time, until the batch or the time budget runs out. */
export async function runDraftWorker(opts: { budgetMs?: number; batch?: number; concurrency?: number } = {}): Promise<DraftWorkerReport> {
  const deadline = Date.now() + (opts.budgetMs ?? 240_000);
  const db = createAdminClient();
  const report: DraftWorkerReport = { claimed: 0, written: 0, retrying: 0, failed: 0, errors: [] };

  while (Date.now() < deadline - 60_000) {
    const { data, error } = await db.rpc("claim_pending_drafts", { p_limit: opts.batch ?? 6 });
    if (error) {
      report.errors.push(`claim: ${error.message}`);
      break;
    }
    const drafts = (data ?? []) as { id: string; generation_attempts: number }[];
    if (!drafts.length) break;
    report.claimed += drafts.length;

    const queue = [...drafts];
    const workers = Array.from({ length: Math.min(opts.concurrency ?? 3, queue.length) }, async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        try {
          const r = await generateStepDraft(d.id);
          if (r.updated) report.written++;
        } catch (err) {
          const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
          const retryable = err instanceof DraftGenerationError ? err.retryable : true;
          report.errors.push(`draft ${d.id}: ${message}`);
          if (!retryable || d.generation_attempts >= MAX_GENERATION_ATTEMPTS) {
            // stays visible in Approvals with a retry button; the lead waits on this step
            await db.from("drafts").update({ status: "failed", error: message, generating_at: null }).eq("id", d.id).eq("status", "pending_generation");
            report.failed++;
          } else {
            // the 5-minute lease doubles as the retry delay
            await db.from("drafts").update({ error: message }).eq("id", d.id);
            report.retrying++;
          }
        }
      }
    });
    await Promise.all(workers);
  }
  return report;
}
