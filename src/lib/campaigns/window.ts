/** Sending windows in a sender's own timezone. Pure, DST-safe via Intl. */

export type SendingWindow = { days: number[]; start: string; end: string }; // days: 1=Mon … 7=Sun

export const DEFAULT_WINDOW: SendingWindow = { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:30" };

type Parts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const fmtCache = new Map<string, Intl.DateTimeFormat>();

export function zonedParts(date: Date, tz: string): Parts {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour, minute: +p.minute, weekday: WEEKDAY[p.weekday] };
}

/** The instant at which the wall clock in `tz` shows the given local time. */
export function fromZoned(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let t = guess;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(t), tz);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const diff = shown - guess;
    if (diff === 0) break;
    t -= diff;
  }
  return new Date(t);
}

const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

export function inWindow(now: Date, w: SendingWindow, tz: string) {
  const p = zonedParts(now, tz);
  const m = p.hour * 60 + p.minute;
  return w.days.includes(p.weekday) && m >= mins(w.start) && m < mins(w.end);
}

/** `from` if it is inside the window, otherwise when the window next opens. */
export function nextSlot(from: Date, w: SendingWindow, tz: string): Date {
  if (!w.days.length) return new Date(from.getTime() + 365 * 86_400_000);
  if (inWindow(from, w, tz)) return from;
  const startM = mins(w.start);
  for (let d = 0; d < 8; d++) {
    const local = zonedParts(new Date(from.getTime() + d * 86_400_000), tz);
    if (!w.days.includes(local.weekday)) continue;
    const open = fromZoned(local.year, local.month, local.day, Math.floor(startM / 60), startM % 60, tz);
    if (open > from) return open;
  }
  return new Date(from.getTime() + 7 * 86_400_000);
}

/** Start of the sender's local day and ISO week (Monday), as instants. Used to count usage. */
export function periodStarts(now: Date, tz: string) {
  const p = zonedParts(now, tz);
  const day = fromZoned(p.year, p.month, p.day, 0, 0, tz);
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - (p.weekday - 1)));
  const week = fromZoned(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate(), 0, 0, tz);
  return { day, week };
}
