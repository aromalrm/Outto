import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Vercel schedules send `Authorization: Bearer $CRON_SECRET`. */
export function cronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * How long a run may keep working. Supabase pg_cron calls the tick every minute with
 * `x-outto-trigger: pg_cron`, so those runs stay short and don't overlap; Vercel's
 * 15-minute schedules keep the long budget as a backup.
 */
export function cronBudgetMs(req: Request, longMs: number) {
  return req.headers.get("x-outto-trigger") === "pg_cron" ? 50_000 : longMs;
}
