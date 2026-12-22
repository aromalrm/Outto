import { describe, expect, it } from "vitest";
import { allRows } from "./pages";

describe("allRows", () => {
  it("reads every page and stops at a short one", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => i);
    const seen: [number, number][] = [];
    const out = await allRows(async (from, to) => {
      seen.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    });
    expect(out).toHaveLength(2500);
    expect(seen).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });
  it("respects max", async () => {
    const out = await allRows(async (from, to) => ({ data: Array.from({ length: to - from + 1 }, () => 1), error: null }), 1500);
    expect(out).toHaveLength(1500);
  });
  it("throws on an error", async () => {
    await expect(allRows(async () => ({ data: null, error: { message: "boom" } }))).rejects.toThrow("boom");
  });
});
