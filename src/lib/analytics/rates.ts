/** Pure helpers for the analytics page. */

export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];
export const parsePeriod = (v: string | undefined): Period => (PERIODS.find((p) => String(p) === v) ?? 30) as Period;

/** A share of a whole, or null when the whole is empty. */
export function rate(part: number, whole: number) {
  return whole > 0 ? part / whole : null;
}

/** "42%", "<1%" for tiny non-zero shares, "–" when there's nothing to divide by. */
export function pct(r: number | null) {
  if (r === null) return "–";
  if (r > 0 && r < 0.005) return "<1%";
  return `${Math.round(r * 100)}%`;
}

/** 1,284 / 12.9K / 1.2M */
export function compact(n: number) {
  if (n < 10_000) return n.toLocaleString("en-US");
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 100_000 ? 1 : 0).replace(/\.0$/, "")}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export type StepRow = { step_index: number; type: string; reached: number; done: number | null; here: number; replied_here: number; dropped_here: number };

/** Where people leave the sequence: the step with the most drop-offs (failures and manual stops), if any. */
export function worstStep(rows: StepRow[]) {
  let worst: StepRow | null = null;
  for (const r of rows) if (r.dropped_here > 0 && (!worst || r.dropped_here > worst.dropped_here)) worst = r;
  return worst;
}
