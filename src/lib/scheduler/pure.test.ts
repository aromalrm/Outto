import { describe, expect, it } from "vitest";
import { capsFor, publicIdFromUrl, randomGap, replySubject, textToHtml } from "./pure";

describe("capsFor", () => {
  it("applies warm-up and maps profile views to the task action", () => {
    const now = new Date("2027-01-10T10:00:00Z");
    const caps = capsFor("linkedin", null, "2027-01-08T09:00:00Z", now); // day 3
    expect(caps).toEqual({
      invite: { daily: 11, weekly: 100 },
      message: { daily: 25 },
      view_profile: { daily: 80 },
    });
    expect(capsFor("email", { email: { daily: 25 } }, null, now)).toEqual({ email: { daily: 25 } });
  });
});

describe("helpers", () => {
  it("keeps the gap inside the range", () => {
    expect(randomGap(45, 180, () => 0)).toBe(45);
    expect(randomGap(45, 180, () => 1)).toBe(180);
  });
  it("escapes and paragraphs email text", () => {
    expect(textToHtml("Hi <Jane>,\n\nLine one\nline two", "Alex\nAcme")).toBe(
      "<p>Hi &lt;Jane&gt;,</p><p>Line one<br>line two</p><br><p>Alex<br>Acme</p>",
    );
  });
  it("reads a LinkedIn public id", () => {
    expect(publicIdFromUrl("https://www.linkedin.com/in/jane-doe-42")).toBe("jane-doe-42");
    expect(publicIdFromUrl(null)).toBeNull();
  });
});

describe("replySubject", () => {
  it("prefixes once", () => {
    expect(replySubject("Intro")).toBe("Re: Intro");
    expect(replySubject("Re: Intro")).toBe("Re: Intro");
    expect(replySubject("RE: re: Intro")).toBe("Re: Intro");
  });
});
