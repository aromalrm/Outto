import { STEP_CHANNEL, StepConfig, type BranchConfig, type Jump, type Step } from "./steps";

/** What the scheduler knows about a lead when deciding the next move. */
export type Facts = {
  connected: boolean;
  hasEmail: boolean;
  hasLinkedin: boolean;
  /** Known only after a profile view; unknown counts as "no". */
  openProfile?: boolean | null;
  /** Read receipt on the last LinkedIn message we sent; loaded only when a condition needs it. */
  openedMessage?: boolean | null;
  /** Lead columns and custom properties, for "field" conditions. */
  fields?: Record<string, unknown>;
};

/** True when a "field" condition holds. Text comparisons ignore case and surrounding spaces. */
export function fieldMatches(c: Pick<BranchConfig, "field" | "op" | "value">, fields: Record<string, unknown> = {}) {
  const raw = fields[c.field.trim()];
  const text = raw === null || raw === undefined ? "" : Array.isArray(raw) ? raw.join(", ") : String(raw);
  const v = text.trim().toLowerCase();
  const want = c.value.trim().toLowerCase();
  switch (c.op) {
    case "is_set":
      return v !== "";
    case "not_set":
      return v === "";
    case "equals":
      return Array.isArray(raw) ? raw.some((x) => String(x).trim().toLowerCase() === want) : v === want;
    case "contains":
      return want !== "" && v.includes(want);
  }
}

export function conditionHolds(c: BranchConfig, facts: Facts) {
  switch (c.condition) {
    case "connected":
      return facts.connected;
    case "has_email":
      return facts.hasEmail;
    case "has_linkedin":
      return facts.hasLinkedin;
    case "opened_message":
      return facts.openedMessage === true;
    case "open_profile":
      return facts.openProfile === true;
    case "field":
      return fieldMatches(c, facts.fields);
  }
}

export type Move =
  | { type: "complete" }
  | { type: "goto"; index: number; reason: string }
  | { type: "sleep"; until: Date }
  | { type: "act"; step: Step; index: number };

const DAY = 86_400_000;

function resolve(jump: Jump, index: number, steps: Step[]): Move {
  if (jump.to === "next") return { type: "goto", index: index + 1, reason: "next" };
  if (jump.to === "end") return { type: "complete" };
  const target = steps.findIndex((s) => s.id === jump.step_id);
  // only forward jumps are valid; anything else ends the sequence rather than loop
  return target > index ? { type: "goto", index: target, reason: "jump" } : { type: "complete" };
}

/**
 * Decides what happens for an enrollment sitting on step `index`, which it entered at `enteredAt`.
 * Pure: the scheduler applies "goto" moves in a loop until it gets act / sleep / complete.
 */
export function nextMove(steps: Step[], index: number, enteredAt: Date, facts: Facts, now: Date): Move {
  const step = steps[index];
  if (!step) return { type: "complete" };

  switch (step.type) {
    case "wait": {
      const { days } = StepConfig.wait.parse(step.config);
      const until = new Date(enteredAt.getTime() + days * DAY);
      return now >= until ? { type: "goto", index: index + 1, reason: "waited" } : { type: "sleep", until };
    }
    case "wait_connected": {
      const c = StepConfig.wait_connected.parse(step.config);
      if (facts.connected) return { type: "goto", index: index + 1, reason: "connected" };
      const timeout = new Date(enteredAt.getTime() + c.timeout_days * DAY);
      if (now >= timeout) return resolve(c.on_timeout, index, steps);
      return { type: "sleep", until: timeout }; // connection webhooks/polling wake it earlier
    }
    case "branch": {
      const c = StepConfig.branch.parse(step.config);
      return conditionHolds(c, facts) ? resolve(c.if_true, index, steps) : resolve(c.if_false, index, steps);
    }
    case "add_tag":
      return { type: "act", step, index };
    case "view_profile":
    case "like_post":
    case "comment_post":
      return facts.hasLinkedin ? { type: "act", step, index } : { type: "goto", index: index + 1, reason: "no_linkedin" };
    case "inmail": {
      if (!facts.hasLinkedin) return { type: "goto", index: index + 1, reason: "no_linkedin" };
      const c = StepConfig.inmail.parse(step.config);
      if (c.open_profile_only && facts.openProfile !== true) return { type: "goto", index: index + 1, reason: "not_open_profile" };
      return { type: "act", step, index };
    }
    case "invite":
      if (!facts.hasLinkedin) return { type: "goto", index: index + 1, reason: "no_linkedin" };
      if (facts.connected) return { type: "goto", index: index + 1, reason: "already_connected" };
      return { type: "act", step, index };
    case "message":
    case "voice_note":
      if (!facts.hasLinkedin) return { type: "goto", index: index + 1, reason: "no_linkedin" };
      if (!facts.connected) return { type: "goto", index: index + 1, reason: "not_connected" };
      return { type: "act", step, index };
    case "email":
      return facts.hasEmail ? { type: "act", step, index } : { type: "goto", index: index + 1, reason: "no_email" };
  }
}

/** Follows goto moves until something has to happen. Guards against runaway loops. */
export function settle(steps: Step[], index: number, enteredAt: Date, facts: Facts, now: Date) {
  const skipped: { index: number; reason: string }[] = [];
  let i = index;
  let entered = enteredAt;
  for (let guard = 0; guard <= steps.length + 1; guard++) {
    const move = nextMove(steps, i, entered, facts, now);
    if (move.type !== "goto") return { move, index: i, enteredAt: entered, skipped };
    skipped.push({ index: i, reason: move.reason });
    i = move.index;
    entered = now;
  }
  return { move: { type: "complete" } as Move, index: i, enteredAt: entered, skipped };
}

/** Round-robins leads across teammates ("seats") that have every channel the sequence needs. */
export type Seat = { userId: string; linkedin?: string; email?: string };

export function buildSeats(senders: { id: string; owner_user_id: string; channel: "linkedin" | "email" }[], needs: { linkedin: boolean; email: boolean }) {
  const byUser = new Map<string, Seat>();
  for (const s of senders) {
    const seat = byUser.get(s.owner_user_id) ?? { userId: s.owner_user_id };
    if (!seat[s.channel]) seat[s.channel] = s.id;
    byUser.set(s.owner_user_id, seat);
  }
  return [...byUser.values()].filter((s) => (!needs.linkedin || s.linkedin) && (!needs.email || s.email));
}

export function channelsNeeded(steps: Step[]) {
  return {
    linkedin: steps.some((s) => STEP_CHANNEL[s.type] === "linkedin"),
    email: steps.some((s) => s.type === "email"),
  };
}
