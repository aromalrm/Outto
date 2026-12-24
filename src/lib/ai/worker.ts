import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { DraftGenerationError } from "./claude";
import { DraftDeferred, generateStepDraft, useFallback } from "./drafts";

export const MAX_GENERATION_ATTEMPTS = 3;
/** Worst case for one draft: two Claude calls (45s, one retry each) plus two 15s Unipile fetches. */
const WORST_DRAFT_MS = 210_000;
/** The lease in claim_pending_drafts: a draft is re-claimable 5 minutes after generating_at. */
const LEASE_MS = 5 * 60_000;

export type DraftWorkerReport = { claimed: number; written: number; deferred: number; released: number; retrying: number; fallback: number; failed: number; errors: string[] };

/**
 * Writes pending AI drafts a few at a time. A draft is only started while there is still time to finish it
 * inside the function's limit; claimed drafts that weren't started are handed back without using a try.
 */
export async function runDraftWorker(opts: { limitMs?: number; batch?: number; concurrency?: number } = {}): Promise<DraftWorkerReport> {
  const started = Date.now();
  const lastStart = started + (opts.limitMs ?? 290_000) - WORST_DRAFT_MS;
  const db = createAdminClient();
  const report: DraftWorkerReport = { claimed: 0, written: 0, deferred: 0, released: 0, retrying: 0, fallback: 0, failed: 0, errors: [] };

  // give a claimed draft back: re-claimable at `at` (default now), and the claim's try doesn't count
  const release = (d: { id: string; generation_attempts: number }, at = new Date(), error: string | null = null) =>
    db
      .from("drafts")
      .update({ generating_at: new Date(at.getTime() - LEASE_MS).toISOString(), generation_attempts: Math.max(0, d.generation_attempts - 1), error })
      .eq("id", d.id)
      .eq("status", "pending_generation");

  while (Date.now() < lastStart) {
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
        if (Date.now() >= lastStart) {
          await release(d);
          report.released++;
          continue;
        }
        try {
          const r = await generateStepDraft(d.id, { deferIfStale: true });
          if (r.updated) report.written++;
        } catch (err) {
          if (err instanceof DraftDeferred) {
            await release(d, err.until, `Waiting to read their profile: ${err.message}`);
            report.deferred++;
            continue;
          }
          const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
          const retryable = err instanceof DraftGenerationError ? err.retryable : true;
          report.errors.push(`draft ${d.id}: ${message}`);
          if (!retryable || d.generation_attempts >= MAX_GENERATION_ATTEMPTS) {
            // the step's fallback copy goes to review instead, if it has one
            if (await useFallback(db, d.id, message).catch(() => false)) {
              report.fallback++;
              continue;
            }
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
