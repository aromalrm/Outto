import { StepConfig, type Jump, type Step } from "./steps";

/** What the scheduler knows about a lead when deciding the next move. */
export type Facts = { connected: boolean; hasEmail: boolean; hasLinkedin: boolean };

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
      const ok = c.condition === "connected" ? facts.connected : c.condition === "has_email" ? facts.hasEmail : facts.hasLinkedin;
      return ok ? { type: "goto", index: index + 1, reason: "branch_true" } : resolve(c.if_false, index, steps);
    }
    case "view_profile":
      return facts.hasLinkedin ? { type: "act", step, index } : { type: "goto", index: index + 1, reason: "no_linkedin" };
    case "invite":
      if (!facts.hasLinkedin) return { type: "goto", index: index + 1, reason: "no_linkedin" };
      if (facts.connected) return { type: "goto", index: index + 1, reason: "already_connected" };
      return { type: "act", step, index };
    case "message":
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
    linkedin: steps.some((s) => ["view_profile", "invite", "wait_connected", "message"].includes(s.type)),
    email: steps.some((s) => s.type === "email"),
  };
}
