import { describe, expect, it } from "vitest";
import { buildSeats, channelsNeeded, nextMove, settle } from "./engine";
import { validateSequence, type Step } from "./steps";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const T = new Date("2027-01-04T10:00:00Z");
const days = (n: number) => new Date(T.getTime() + n * 86_400_000);
const facts = { connected: false, hasEmail: true, hasLinkedin: true };

const seq: Step[] = [
  { id: id(1), type: "view_profile", config: {} },
  { id: id(2), type: "invite", config: { note: null } },
  { id: id(3), type: "wait_connected", config: { timeout_days: 7, on_timeout: { to: "step", step_id: id(5) } } },
  { id: id(4), type: "message", config: { content: { mode: "template", template: "Hi {{first_name|there}}", prompt: "" } } },
  { id: id(5), type: "email", config: { subject: "Quick one", content: { mode: "template", template: "Hi", prompt: "" }, new_thread: false } },
];

describe("nextMove", () => {
  it("acts on the first step", () => {
    expect(nextMove(seq, 0, T, facts, T)).toMatchObject({ type: "act", index: 0 });
  });

  it("sleeps while waiting for a connection, then jumps on timeout", () => {
    expect(nextMove(seq, 2, T, facts, days(3))).toEqual({ type: "sleep", until: days(7) });
    expect(nextMove(seq, 2, T, facts, days(7))).toMatchObject({ type: "goto", index: 4 });
    expect(nextMove(seq, 2, T, { ...facts, connected: true }, days(1))).toMatchObject({ type: "goto", index: 3 });
  });

  it("skips steps the lead can't receive", () => {
    expect(nextMove(seq, 1, T, { ...facts, connected: true }, T)).toMatchObject({ type: "goto", reason: "already_connected" });
    expect(nextMove(seq, 4, T, { ...facts, hasEmail: false }, T)).toMatchObject({ type: "goto", reason: "no_email" });
    expect(nextMove(seq, 9, T, facts, T)).toEqual({ type: "complete" });
  });

  it("settles through skips to the next action", () => {
    const r = settle(seq, 2, T, facts, days(8));
    expect(r.move).toMatchObject({ type: "act", index: 4 });
    expect(r.skipped).toEqual([{ index: 2, reason: "jump" }]);
  });

  it("never loops on a backwards jump", () => {
    const loop: Step[] = [
      { id: id(1), type: "view_profile", config: {} },
      { id: id(2), type: "branch", config: { condition: "has_email", if_false: { to: "step", step_id: id(1) } } },
    ];
    expect(nextMove(loop, 1, T, { ...facts, hasEmail: false }, T)).toEqual({ type: "complete" });
  });
});

describe("validateSequence", () => {
  it("passes a good sequence", () => {
    expect(validateSequence(seq, { linkedin: true, email: true }).filter((i) => i.level === "error")).toEqual([]);
  });

  it("catches missing senders, unknown variables, long notes and backward jumps", () => {
    const bad: Step[] = [
      { id: id(1), type: "invite", config: { note: { mode: "template", template: "x".repeat(301), prompt: "" } } },
      { id: id(2), type: "message", config: { content: { mode: "template", template: "Hi {{nickname}}", prompt: "" } } },
      { id: id(3), type: "branch", config: { condition: "connected", if_false: { to: "step", step_id: id(1) } } },
      { id: id(4), type: "email", config: { subject: "", content: { mode: "template", template: "Hi", prompt: "" }, new_thread: false } },
    ];
    const msgs = validateSequence(bad, { linkedin: true, email: false }).map((i) => `${i.level}:${i.step}:${i.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining([
        "error:1:Invite notes are limited to 300 characters.",
        "error:2:Unknown variable: {{nickname}}",
        "warning:2:LinkedIn messages only reach 1st-degree connections. Others will be skipped.",
        "error:3:Can only jump forward.",
        "error:4:Needs a mailbox on this campaign.",
        "error:4:Add a subject.",
      ]),
    );
  });
});

describe("seats", () => {
  const senders = [
    { id: "li-a", owner_user_id: "a", channel: "linkedin" as const },
    { id: "em-a", owner_user_id: "a", channel: "email" as const },
    { id: "li-b", owner_user_id: "b", channel: "linkedin" as const },
  ];
  it("pairs each teammate's accounts and drops incomplete seats", () => {
    expect(buildSeats(senders, channelsNeeded(seq))).toEqual([{ userId: "a", linkedin: "li-a", email: "em-a" }]);
    expect(buildSeats(senders, { linkedin: true, email: false })).toHaveLength(2);
  });
});
