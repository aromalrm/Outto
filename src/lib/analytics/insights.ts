/** Pure rules for R9: funnel rows, account health and what to fix. No I/O, so they're tested directly. */
import { rate } from "./rates";

export type Funnel = {
  contacted: number;
  invited: number;
  accepted: number;
  replied: number;
  interested: number;
  booked: number;
  /** invites sent at least a week ago, and how many of those were accepted: what acceptance is judged on */
  settledInvited: number;
  settledAccepted: number;
};
export const EMPTY_FUNNEL: Funnel = { contacted: 0, invited: 0, accepted: 0, replied: 0, interested: 0, booked: 0, settledInvited: 0, settledAccepted: 0 };

/** Below these volumes a rate says more about chance than about the campaign. */
export const MIN_INVITES = 30;
export const MIN_CONTACTED = 30;
export const MIN_REPLIES = 10;

export const RATE_LIMITS = {
  /** acceptance below this hurts the account: LinkedIn restricts members whose invites go ignored */
  lowAcceptance: 0.2,
  riskyAcceptance: 0.12,
  /** replies from people who accepted the invite */
  lowReplyAfterAccept: 0.15,
  lowInterest: 0.15,
  failures: 0.2,
};

export const WARMUP_DAYS = 14;

/** A share that can't pass 100%: labels and bookings don't always follow the step before them. */
const capped = (part: number, whole: number) => {
  const r = rate(part, whole);
  return r === null ? null : Math.min(r, 1);
};

/** The funnel's steps with each one's rate; acceptance is of invites, meetings of replies. */
export function funnelSteps(f: Funnel) {
  return [
    { key: "contacted", label: "Contacted", n: f.contacted, rate: null as number | null, of: "" },
    { key: "accepted", label: "Accepted", n: f.accepted, rate: capped(f.accepted, f.invited), of: `of ${f.invited} invited` },
    { key: "replied", label: "Replied", n: f.replied, rate: capped(f.replied, f.contacted), of: "of contacted" },
    { key: "interested", label: "Interested", n: f.interested, rate: capped(f.interested, f.replied), of: "of replies" },
    { key: "booked", label: "Meetings", n: f.booked, rate: capped(f.booked, f.replied), of: "of replies" },
  ];
}

export type HealthInput = {
  channel: "linkedin" | "email";
  status: string;
  statusDetail: string | null;
  invitePausedUntil: string | null;
  warmupStartedAt: string | null;
  /** invites at least a week old, and how many were accepted: newer ones haven't had a chance yet */
  invited: number;
  accepted: number;
  done: number;
  failed: number;
  lastError: string | null;
};

export type Health = { level: "healthy" | "watch" | "risk"; label: string; notes: string[] };

/** One account's health: anything that stops it sending, then what could get it restricted, then softer signs. */
export function senderHealth(s: HealthInput, now = new Date()): Health {
  const notes: string[] = [];
  let level = "healthy" as Health["level"];
  const raise = (to: Health["level"], note: string) => {
    if (to === "risk" || (to === "watch" && level === "healthy")) level = to;
    notes.push(note);
  };

  if (s.status === "needs_reauth") raise("risk", "Disconnected from LinkedIn: reconnect it to keep sending.");
  else if (s.status === "paused") raise("watch", s.statusDetail === "Plan ended" ? "Paused because the plan ended." : "Paused: nothing sends from it.");
  else if (s.status === "connecting") raise("watch", "Still connecting.");

  if (s.invitePausedUntil && new Date(s.invitePausedUntil) > now) {
    raise("watch", `LinkedIn's weekly invitation limit was reached; invites resume ${new Date(s.invitePausedUntil).toUTCString().slice(0, 16)}.`);
  }
  if (s.channel === "linkedin" && s.invited >= MIN_INVITES) {
    const r = s.accepted / s.invited;
    if (r < RATE_LIMITS.riskyAcceptance) raise("risk", `Only ${Math.round(r * 100)}% of invites accepted: LinkedIn restricts accounts whose invites go ignored. Send fewer, better-targeted invites.`);
    else if (r < RATE_LIMITS.lowAcceptance) raise("watch", `${Math.round(r * 100)}% of invites accepted, below the 20% that keeps an account safe.`);
  }
  const attempts = s.done + s.failed;
  if (attempts >= 10 && s.failed / attempts > RATE_LIMITS.failures) {
    raise("watch", `${s.failed} of ${attempts} sends failed${s.lastError ? ` (latest: ${s.lastError.slice(0, 120)})` : ""}.`);
  }
  if (s.channel === "linkedin" && s.warmupStartedAt) {
    const day = Math.floor((now.getTime() - new Date(s.warmupStartedAt).getTime()) / 86_400_000) + 1;
    if (day >= 1 && day <= WARMUP_DAYS) notes.push(`Warming up: day ${day} of ${WARMUP_DAYS}, with lower daily limits.`);
  }
  const label = level === "risk" ? "At risk" : level === "watch" ? "Watch" : "Healthy";
  return { level, label, notes };
}

export type Fix = { severity: 1 | 2 | 3; title: string; detail: string; href?: string };

export type FixInput = {
  days: number;
  /** everything sent in the period, follow-ups included */
  sent: number;
  total: Funnel;
  campaigns: { id: string; name: string; status: string; funnel: Funnel }[];
  senders: { id: string; name: string; health: Health; staleReview: number }[];
  worstStep: { campaignId: string; campaignName: string; step: number; label: string; dropped: number; reached: number } | null;
};

const pct = (r: number) => `${Math.round(r * 100)}%`;

/**
 * What to fix first, most urgent first: accounts that can't send or are at risk, campaigns whose
 * numbers are clearly off, and work stuck waiting for people. At most `limit` items.
 */
export function whatToFix(i: FixInput, limit = 6): Fix[] {
  const out: Fix[] = [];
  for (const s of i.senders) {
    if (s.health.level === "risk") out.push({ severity: 1, title: `${s.name} is at risk`, detail: s.health.notes[0] ?? "", href: "/senders" });
  }
  const stale = i.senders.reduce((n, s) => n + s.staleReview, 0);
  if (stale > 0) {
    out.push({
      severity: 1,
      title: `${stale} draft${stale === 1 ? "" : "s"} waiting over a day for review`,
      detail: "Nothing in a sequence goes out until it's approved, so these leads are standing still.",
      href: "/approvals",
    });
  }
  for (const c of i.campaigns) {
    const f = c.funnel;
    // judged on invites at least a week old: newer ones may still be accepted
    if (f.settledInvited >= MIN_INVITES && f.settledAccepted / f.settledInvited < RATE_LIMITS.lowAcceptance) {
      out.push({
        severity: 2,
        title: `${c.name}: ${pct(f.settledAccepted / f.settledInvited)} of invites accepted`,
        detail: "Tighten who's in the list (role, seniority, region), or try the invite without a note or with a shorter, specific one.",
        href: `/campaigns/${c.id}`,
      });
    } else if (f.accepted >= MIN_CONTACTED && f.replied / f.accepted < RATE_LIMITS.lowReplyAfterAccept) {
      out.push({
        severity: 2,
        title: `${c.name}: people accept but rarely reply (${pct(f.replied / f.accepted)} of those who accepted)`,
        detail: "The first message after connecting isn't landing. Make it about them, shorter, and end with an easy question.",
        href: `/campaigns/${c.id}`,
      });
    }
    if (f.replied >= MIN_REPLIES && f.interested / f.replied < RATE_LIMITS.lowInterest) {
      out.push({
        severity: 3,
        title: `${c.name}: replies, but few interested (${pct(f.interested / f.replied)} of replies)`,
        detail: "People answer but don't want it: check the offer and whether the list matches who buys.",
        href: `/inbox`,
      });
    }
  }
  if (i.worstStep && i.worstStep.reached >= MIN_CONTACTED && i.worstStep.dropped / i.worstStep.reached >= 0.25) {
    const w = i.worstStep;
    out.push({
      severity: 3,
      title: `${w.campaignName}: ${w.dropped} people stop at step ${w.step} (${w.label})`,
      detail: "Look at why they stop there: failures, manual stops or a condition that sends them out.",
      href: `/analytics?campaign=${w.campaignId}#steps`,
    });
  }
  const active = i.campaigns.some((c) => c.status === "active");
  if (active && i.sent === 0) {
    out.push({
      severity: 1,
      title: `Nothing sent in the last ${i.days} days`,
      detail: "There are active campaigns but nothing went out: check senders, sending windows and the approval queue.",
      href: "/campaigns",
    });
  }
  return out.sort((a, b) => a.severity - b.severity).slice(0, limit);
}

/** Leaderboard order: enough volume first, then the rate, then volume. */
export function rankBy<T>(rows: T[], part: (r: T) => number, whole: (r: T) => number, min: number) {
  return [...rows].sort((a, b) => {
    const ea = whole(a) >= min ? 1 : 0;
    const eb = whole(b) >= min ? 1 : 0;
    if (ea !== eb) return eb - ea;
    const ra = rate(part(a), whole(a)) ?? -1;
    const rb = rate(part(b), whole(b)) ?? -1;
    return rb - ra || whole(b) - whole(a);
  });
}
