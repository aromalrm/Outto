import { describe, expect, it } from "vitest";
import { DEFAULT_WINDOW, fromZoned, inWindow, nextSlot, periodStarts } from "./window";

describe("sending window", () => {
  it("converts local wall time across zones and DST", () => {
    expect(fromZoned(2027, 1, 4, 9, 0, "Asia/Kolkata").toISOString()).toBe("2027-01-04T03:30:00.000Z");
    expect(fromZoned(2027, 1, 4, 9, 0, "Europe/London").toISOString()).toBe("2027-01-04T09:00:00.000Z");
    expect(fromZoned(2027, 7, 5, 9, 0, "Europe/London").toISOString()).toBe("2027-07-05T08:00:00.000Z");
    expect(fromZoned(2027, 7, 5, 9, 0, "America/New_York").toISOString()).toBe("2027-07-05T13:00:00.000Z");
  });

  it("knows when it is inside the window", () => {
    // Monday 2027-01-04 10:00 London
    expect(inWindow(new Date("2027-01-04T10:00:00Z"), DEFAULT_WINDOW, "Europe/London")).toBe(true);
    expect(inWindow(new Date("2027-01-04T17:30:00Z"), DEFAULT_WINDOW, "Europe/London")).toBe(false);
    expect(inWindow(new Date("2027-01-09T10:00:00Z"), DEFAULT_WINDOW, "Europe/London")).toBe(false); // Saturday
  });

  it("finds the next opening", () => {
    // Friday 18:00 London -> Monday 09:00
    expect(nextSlot(new Date("2027-01-08T18:00:00Z"), DEFAULT_WINDOW, "Europe/London").toISOString()).toBe("2027-01-11T09:00:00.000Z");
    // Monday 07:00 Kolkata (01:30Z) -> same day 09:00 Kolkata
    expect(nextSlot(new Date("2027-01-04T01:30:00Z"), DEFAULT_WINDOW, "Asia/Kolkata").toISOString()).toBe("2027-01-04T03:30:00.000Z");
    const inside = new Date("2027-01-05T12:00:00Z");
    expect(nextSlot(inside, DEFAULT_WINDOW, "Europe/London")).toBe(inside);
  });

  it("gives local day and Monday starts", () => {
    // Wednesday 2027-01-06 02:00Z is still Tuesday evening in New York
    const { day, week } = periodStarts(new Date("2027-01-06T02:00:00Z"), "America/New_York");
    expect(day.toISOString()).toBe("2027-01-05T05:00:00.000Z");
    expect(week.toISOString()).toBe("2027-01-04T05:00:00.000Z");
  });
});
