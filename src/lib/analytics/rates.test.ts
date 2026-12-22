import { describe, expect, it } from "vitest";
import { compact, parsePeriod, pct, rate, worstStep } from "./rates";

describe("analytics helpers", () => {
  it("formats rates", () => {
    expect(pct(rate(1, 3))).toBe("33%");
    expect(pct(rate(0, 0))).toBe("–");
    expect(pct(rate(1, 1000))).toBe("<1%");
    expect(pct(rate(0, 10))).toBe("0%");
  });
  it("compacts big numbers", () => {
    expect(compact(1284)).toBe("1,284");
    expect(compact(12_900)).toBe("12.9K");
    expect(compact(250_000)).toBe("250K");
    expect(compact(1_200_000)).toBe("1.2M");
  });
  it("parses the period", () => {
    expect(parsePeriod("7")).toBe(7);
    expect(parsePeriod("365")).toBe(30);
    expect(parsePeriod(undefined)).toBe(30);
  });
  it("finds the step people drop at", () => {
    const row = (i: number, dropped: number) => ({ step_index: i, type: "message", reached: 10, done: 5, here: 0, replied_here: 0, dropped_here: dropped });
    expect(worstStep([row(0, 1), row(1, 4), row(2, 2)])?.step_index).toBe(1);
    expect(worstStep([row(0, 0)])).toBeNull();
  });
});
