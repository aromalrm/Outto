import { describe, expect, it } from "vitest";
import { EMPTY_FUNNEL, funnelSteps, rankBy, senderHealth, whatToFix, type HealthInput } from "./insights";

const now = new Date("2026-12-24T12:00:00Z");
const base: HealthInput = {
  channel: "linkedin",
  status: "ok",
  statusDetail: null,
  invitePausedUntil: null,
  warmupStartedAt: "2026-11-01T00:00:00Z",
  invited: 0,
  accepted: 0,
  done: 0,
  failed: 0,
  lastError: null,
};

describe("senderHealth", () => {
  it("is healthy with nothing wrong", () => {
    expect(senderHealth({ ...base, invited: 100, accepted: 40, done: 100 }, now)).toMatchObject({ level: "healthy", notes: [] });
  });
  it("puts a disconnected account at risk", () => {
    expect(senderHealth({ ...base, status: "needs_reauth" }, now).level).toBe("risk");
  });
  it("flags low acceptance only with enough invites", () => {
    expect(senderHealth({ ...base, invited: 10, accepted: 0 }, now).level).toBe("healthy");
    expect(senderHealth({ ...base, invited: 50, accepted: 8 }, now).level).toBe("watch");
    expect(senderHealth({ ...base, invited: 50, accepted: 4 }, now).level).toBe("risk");
  });
  it("watches a paused invite limit and many failures", () => {
    expect(senderHealth({ ...base, invitePausedUntil: "2026-12-26T00:00:00Z" }, now).level).toBe("watch");
    const h = senderHealth({ ...base, done: 10, failed: 5, lastError: "429" }, now);
    expect(h.level).toBe("watch");
    expect(h.notes[0]).toContain("5 of 15");
  });
  it("notes the warm-up day without lowering the level", () => {
    const h = senderHealth({ ...base, warmupStartedAt: "2026-12-20T00:00:00Z" }, now);
    expect(h).toMatchObject({ level: "healthy" });
    expect(h.notes[0]).toContain("day 5 of 14");
  });
  it("a risk is never lowered by a later watch", () => {
    expect(senderHealth({ ...base, status: "needs_reauth", invitePausedUntil: "2026-12-26T00:00:00Z" }, now).level).toBe("risk");
  });
});

describe("funnelSteps", () => {
  it("rates acceptance against invites, meetings against replies", () => {
    const s = funnelSteps({ ...EMPTY_FUNNEL, contacted: 100, invited: 80, accepted: 20, replied: 10, interested: 4, booked: 2 });
    expect(s.map((x) => x.rate)).toEqual([null, 0.25, 0.1, 0.4, 0.2]);
  });
  it("never shows more than 100%", () => {
    const s = funnelSteps({ ...EMPTY_FUNNEL, contacted: 10, replied: 2, interested: 3, booked: 5 });
    expect(s.map((x) => x.rate)).toEqual([null, null, 0.2, 1, 1]);
  });
  it("has no rate where there is nothing to divide", () => {
    expect(funnelSteps(EMPTY_FUNNEL).every((x) => x.rate === null)).toBe(true);
  });
});

describe("whatToFix", () => {
  const healthy = { level: "healthy" as const, label: "Healthy", notes: [] };
  it("lists risky accounts and stale reviews first, then campaign problems", () => {
    const fixes = whatToFix({
      days: 30,
      sent: 300,
      total: { ...EMPTY_FUNNEL, contacted: 200 },
      campaigns: [
        { id: "c1", name: "CTOs", status: "active", funnel: { ...EMPTY_FUNNEL, contacted: 100, invited: 100, accepted: 10, replied: 2, settledInvited: 100, settledAccepted: 10 } },
        { id: "c2", name: "Founders", status: "active", funnel: { ...EMPTY_FUNNEL, contacted: 100, invited: 100, accepted: 50, replied: 4, settledInvited: 100, settledAccepted: 50 } },
      ],
      senders: [
        { id: "s1", name: "Jane", health: { level: "risk", label: "At risk", notes: ["Disconnected"] }, staleReview: 0 },
        { id: "s2", name: "Bob", health: healthy, staleReview: 3 },
      ],
      worstStep: null,
    });
    expect(fixes.map((f) => f.title)).toEqual([
      "Jane is at risk",
      "3 drafts waiting over a day for review",
      "CTOs: 10% of invites accepted",
      "Founders: people accept but rarely reply (8% of those who accepted)",
    ]);
  });
  it("says so when active campaigns sent nothing, and not while follow-ups go out", () => {
    const input = { days: 7, total: EMPTY_FUNNEL, campaigns: [{ id: "c", name: "A", status: "active", funnel: EMPTY_FUNNEL }], senders: [], worstStep: null };
    expect(whatToFix({ ...input, sent: 0 })[0].title).toBe("Nothing sent in the last 7 days");
    expect(whatToFix({ ...input, sent: 40 })).toEqual([]);
  });
  it("doesn't judge acceptance on invites still pending", () => {
    const funnel = { ...EMPTY_FUNNEL, contacted: 60, invited: 60, accepted: 3, settledInvited: 5, settledAccepted: 2 };
    expect(whatToFix({ days: 7, sent: 60, total: funnel, campaigns: [{ id: "c", name: "A", status: "active", funnel }], senders: [], worstStep: null })).toEqual([]);
  });
  it("stays quiet on small numbers", () => {
    const fixes = whatToFix({
      days: 30,
      sent: 10,
      total: { ...EMPTY_FUNNEL, contacted: 10 },
      campaigns: [{ id: "c", name: "A", status: "active", funnel: { ...EMPTY_FUNNEL, contacted: 10, invited: 10, settledInvited: 10 } }],
      senders: [],
      worstStep: null,
    });
    expect(fixes).toEqual([]);
  });
});

describe("rankBy", () => {
  it("ranks rows with enough volume first, then by rate", () => {
    const rows = [
      { n: "small", part: 5, whole: 5 },
      { n: "good", part: 40, whole: 100 },
      { n: "ok", part: 20, whole: 100 },
    ];
    expect(rankBy(rows, (r) => r.part, (r) => r.whole, 30).map((r) => r.n)).toEqual(["good", "ok", "small"]);
  });
});
