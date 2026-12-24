import { describe, expect, it } from "vitest";
import { fillMatches, fixedParts, hasInstructions, instructionSpans } from "./fill";

const t = "Hi Jane,\n\n[one line about their latest post]. We help teams like Acme [what we do, in their words].\n\nWorth a quick chat?";

describe("[instruction] spans", () => {
  it("finds instructions and the fixed wording around them", () => {
    expect(instructionSpans(t)).toEqual(["one line about their latest post", "what we do, in their words"]);
    expect(hasInstructions("Hi {{first_name}}, nothing to fill")).toBe(false);
    expect(hasInstructions("[x]")).toBe(false); // too short to be an instruction
    expect(fixedParts(t)).toEqual(["hi jane,", ". we help teams like acme", ". worth a quick chat?"]);
  });

  it("accepts a fill that keeps the fixed wording", () => {
    const out = "Hi Jane,\n\nLoved your post on onboarding churn. We help teams like Acme cut it in half.\n\nWorth a quick chat?";
    expect(fillMatches(t, out)).toBe(true);
  });

  it("rejects changed wording, reordering or a span left unfilled", () => {
    expect(fillMatches(t, "Hey Jane, loved your post. We help teams like Acme do X. Worth a quick chat?")).toBe(false);
    expect(fillMatches(t, "Worth a quick chat? Hi Jane, x. We help teams like Acme y.")).toBe(false);
    expect(fillMatches(t, "Hi Jane, [one line about their latest post]. We help teams like Acme y. Worth a quick chat?")).toBe(false);
  });
});

import { validateSequence, type Step } from "./steps";

describe("fallback copy and [instruction] validation", () => {
  const sid = (n: number) => `00000000-0000-4000-8000-00000000001${n}`;
  const msgs = (steps: Step[]) => validateSequence(steps, { linkedin: true, email: true }).map((i) => `${i.level}:${i.step}:${i.message}`);

  it("asks for a fallback on bracketed templates and checks the fallback itself", () => {
    const steps: Step[] = [
      { id: sid(1), type: "invite", config: { note: { mode: "template", template: "Hi {{first_name|there}}, [a line about their role]", prompt: "" } } },
      { id: sid(2), type: "wait_connected", config: { timeout_days: 7 } },
      { id: sid(3), type: "message", config: { content: { mode: "ai", template: "", prompt: "Say hi", fallback: "Hi {{nick}}, [x y]" } } },
      { id: sid(4), type: "voice_note", config: { notes: "Mention {{companyy}}" } },
    ];
    expect(msgs(steps)).toEqual(
      expect.arrayContaining([
        "warning:1:Claude fills the [instructions]. Add a fallback so the lead still gets a message if it can't.",
        "error:3:Unknown variable in the fallback: {{nick}}",
        "error:3:The fallback is sent as written, so it can't have [instructions].",
        "error:4:Unknown variable: {{companyy}}",
      ]),
    );
  });

  it("is quiet when a fallback is set", () => {
    const steps: Step[] = [
      { id: sid(1), type: "invite", config: { note: { mode: "template", template: "Hi {{first_name|there}}, [a line about their role]", prompt: "", fallback: "Hi {{first_name|there}}, would love to connect." } } },
    ];
    expect(validateSequence(steps, { linkedin: true, email: true })).toEqual([]);
  });
});
