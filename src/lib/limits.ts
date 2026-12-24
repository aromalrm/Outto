/** Sending limits and warm-up (spec 4.1). Pure functions: used by UI and the scheduler. */

export type Action = "invite" | "message" | "profile_view" | "like" | "comment" | "voice" | "inmail" | "email";
export type Cap = { daily: number; weekly?: number };
export type Limits = Partial<Record<Action, Cap>>;

export const DEFAULT_LIMITS: Record<"linkedin" | "email", Limits> = {
  linkedin: {
    invite: { daily: 20, weekly: 100 },
    message: { daily: 50 },
    profile_view: { daily: 80 },
    like: { daily: 40 },
    comment: { daily: 20 },
    voice: { daily: 15 },
    // InMails, including free ones to Open Profiles; paid InMail credits are LinkedIn's own monthly limit
    inmail: { daily: 10, weekly: 40 },
  },
  email: {
    email: { daily: 40 },
  },
};

/** Warm-up ramps: start value and daily increment until the cap is reached. */
export const WARMUP: Partial<Record<Action, { start: number; step: number }>> = {
  invite: { start: 5, step: 3 },
  message: { start: 15, step: 5 },
  comment: { start: 5, step: 2 },
  voice: { start: 3, step: 2 },
  inmail: { start: 3, step: 1 },
  email: { start: 10, step: 5 },
};

export const ACTION_LABEL: Record<Action, string> = {
  invite: "Invites",
  message: "Messages",
  profile_view: "Profile views",
  like: "Post likes",
  comment: "Comments",
  voice: "Voice notes",
  inmail: "InMails",
  email: "Emails",
};

export function warmupDay(warmupStartedAt: string | Date | null, now = new Date()) {
  if (!warmupStartedAt) return null;
  const start = new Date(warmupStartedAt);
  return Math.floor((now.getTime() - start.getTime()) / 86_400_000) + 1;
}

/** Today's effective daily cap, accounting for warm-up. */
export function effectiveDaily(action: Action, cap: Cap, warmupStartedAt: string | Date | null, now = new Date()) {
  const ramp = WARMUP[action];
  const day = warmupDay(warmupStartedAt, now);
  if (!ramp || day === null) return cap.daily;
  return Math.min(cap.daily, ramp.start + ramp.step * (day - 1));
}

/** Days until warm-up reaches the full cap for an action (0 when done). */
export function warmupDaysLeft(action: Action, cap: Cap, warmupStartedAt: string | Date | null, now = new Date()) {
  const ramp = WARMUP[action];
  const day = warmupDay(warmupStartedAt, now);
  if (!ramp || day === null) return 0;
  const fullDay = Math.ceil((cap.daily - ramp.start) / ramp.step) + 1;
  return Math.max(0, fullDay - day);
}

export function mergeLimits(channel: "linkedin" | "email", stored: Limits | null | undefined): Limits {
  return { ...DEFAULT_LIMITS[channel], ...(stored ?? {}) };
}
