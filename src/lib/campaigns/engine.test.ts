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

describe("conditions with yes/no paths", () => {
  const branch = (cfg: Record<string, unknown>): Step[] => [
    { id: id(1), type: "branch", config: { if_true: { to: "step", step_id: id(3) }, if_false: { to: "next" }, ...cfg } },
    { id: id(2), type: "like_post", config: {} },
    { id: id(3), type: "inmail", config: { subject: "Hi", content: { mode: "template", template: "Hi", prompt: "" }, open_profile_only: true } },
  ];

  it("takes the yes path and the no path", () => {
    const s = branch({ condition: "open_profile" });
    expect(nextMove(s, 0, T, { ...facts, openProfile: true }, T)).toMatchObject({ type: "goto", index: 2 });
    expect(nextMove(s, 0, T, { ...facts, openProfile: null }, T)).toMatchObject({ type: "goto", index: 1 });
  });

  it("keeps old branches working: yes continues by default", () => {
    const old: Step[] = [{ id: id(1), type: "branch", config: { condition: "has_email", if_false: { to: "end" } } }, ...seq];
    expect(nextMove(old, 0, T, facts, T)).toMatchObject({ type: "goto", index: 1 });
    expect(nextMove(old, 0, T, { ...facts, hasEmail: false }, T)).toEqual({ type: "complete" });
  });

  it("checks read receipts and lead fields", () => {
    expect(nextMove(branch({ condition: "opened_message" }), 0, T, { ...facts, openedMessage: true }, T)).toMatchObject({ index: 2 });
    expect(nextMove(branch({ condition: "opened_message" }), 0, T, { ...facts, openedMessage: null }, T)).toMatchObject({ index: 1 });
    const f = { ...facts, fields: { title: "VP Sales", tags: ["warm"], industry: "" } };
    expect(nextMove(branch({ condition: "field", field: "title", op: "contains", value: "sales" }), 0, T, f, T)).toMatchObject({ index: 2 });
    expect(nextMove(branch({ condition: "field", field: "tags", op: "equals", value: "Warm" }), 0, T, f, T)).toMatchObject({ index: 2 });
    expect(nextMove(branch({ condition: "field", field: "industry", op: "not_set" }), 0, T, f, T)).toMatchObject({ index: 2 });
    expect(nextMove(branch({ condition: "field", field: "missing", op: "is_set" }), 0, T, f, T)).toMatchObject({ index: 1 });
  });

  it("sends Open-Profile-only InMails only to Open Profiles", () => {
    const s = branch({ condition: "connected" });
    expect(nextMove(s, 2, T, { ...facts, openProfile: true }, T)).toMatchObject({ type: "act" });
    expect(nextMove(s, 2, T, { ...facts, openProfile: false }, T)).toMatchObject({ type: "goto", reason: "not_open_profile" });
  });
});

describe("new steps", () => {
  it("acts on likes, comments and tags, and needs LinkedIn for post steps", () => {
    const s: Step[] = [
      { id: id(1), type: "like_post", config: {} },
      { id: id(2), type: "comment_post", config: { content: { mode: "ai", template: "", prompt: "Ask about it" } } },
      { id: id(3), type: "add_tag", config: { tag: "warm" } },
    ];
    expect(nextMove(s, 0, T, facts, T)).toMatchObject({ type: "act" });
    expect(nextMove(s, 1, T, { ...facts, hasLinkedin: false }, T)).toMatchObject({ type: "goto", reason: "no_linkedin" });
    expect(nextMove(s, 2, T, { ...facts, hasLinkedin: false }, T)).toMatchObject({ type: "act" });
    expect(channelsNeeded(s)).toEqual({ linkedin: true, email: false });
  });

  it("validates new steps", () => {
    const s: Step[] = [
      { id: id(1), type: "add_tag", config: { tag: " " } },
      { id: id(2), type: "inmail", config: { subject: "", content: { mode: "template", template: "Hi", prompt: "" }, open_profile_only: true } },
      { id: id(3), type: "branch", config: { condition: "field", field: "", if_false: { to: "end" } } },
    ];
    const msgs = validateSequence(s, { linkedin: true, email: false }).map((i) => `${i.level}:${i.step}:${i.message}`);
    expect(msgs.some((m) => m.startsWith("error:1:"))).toBe(true); // tag can't be blank
    expect(msgs).toContain("error:2:Add a subject.");
    expect(msgs.some((m) => m.startsWith("warning:2:Open Profile"))).toBe(true);
    expect(msgs).toContain("error:3:Choose the field to check.");
  });
});

describe("voice notes", () => {
  const s: Step[] = [{ id: id(1), type: "voice_note", config: { notes: "Thank them" } }];
  it("reach 1st-degree connections only", () => {
    expect(nextMove(s, 0, T, { ...facts, connected: true }, T)).toMatchObject({ type: "act" });
    expect(nextMove(s, 0, T, facts, T)).toMatchObject({ type: "goto", reason: "not_connected" });
    expect(channelsNeeded(s)).toEqual({ linkedin: true, email: false });
  });
  it("warn when not after a connection, and never go through Claude", () => {
    const msgs = validateSequence(s, { linkedin: true, email: false });
    expect(msgs.some((m) => m.level === "warning" && m.message.includes("1st-degree"))).toBe(true);
    expect(msgs.some((m) => m.level === "error")).toBe(false);
  });
});
