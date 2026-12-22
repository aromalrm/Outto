import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseCalCom, parseCalendly, verifyCalCom, verifyCalendly } from "./parse";

const secret = "s3cret-s3cret-s3cret";
const sign = (data: string) => createHmac("sha256", secret).update(data).digest("hex");

describe("booking webhooks", () => {
  it("verifies Calendly signatures and rejects old or wrong ones", () => {
    const body = '{"event":"invitee.created"}';
    const t = 1_700_000_000;
    const header = `t=${t},v1=${sign(`${t}.${body}`)}`;
    expect(verifyCalendly(header, body, secret, t * 1000 + 10_000)).toBe(true);
    expect(verifyCalendly(header, body, secret, t * 1000 + 600_000)).toBe(false);
    expect(verifyCalendly(header, body + " ", secret, t * 1000)).toBe(false);
    expect(verifyCalendly(null, body, secret)).toBe(false);
  });
  it("verifies Cal.com signatures", () => {
    const body = '{"triggerEvent":"BOOKING_CREATED"}';
    expect(verifyCalCom(sign(body), body, secret)).toBe(true);
    expect(verifyCalCom(sign(body), body, "other-secret-other")).toBe(false);
  });
  it("parses Calendly invitees", () => {
    const e = parseCalendly({
      event: "invitee.created",
      payload: { email: "Ana@Acme.com", name: "Ana", uri: "https://api.calendly.com/x/invitees/1", scheduled_event: { start_time: "2026-12-29T10:00:00Z" } },
    });
    expect(e).toMatchObject({ kind: "created", attendees: [{ email: "ana@acme.com", name: "Ana" }], startsAt: "2026-12-29T10:00:00Z" });
    expect(parseCalendly({ event: "routing_form_submission.created", payload: {} })).toBeNull();
  });
  it("parses Cal.com bookings, including reschedules and cancellations", () => {
    const base = { uid: "new", startTime: "2026-12-29T10:00:00Z", attendees: [{ email: "Ana@acme.com", name: "Ana" }] };
    expect(parseCalCom({ triggerEvent: "BOOKING_CREATED", payload: base })).toMatchObject({ kind: "created", externalId: "new", replaces: null });
    expect(parseCalCom({ triggerEvent: "BOOKING_RESCHEDULED", payload: { ...base, rescheduleUid: "old" } })).toMatchObject({ kind: "created", replaces: "old" });
    expect(parseCalCom({ triggerEvent: "BOOKING_CANCELLED", payload: base })?.kind).toBe("canceled");
    expect(parseCalCom({ triggerEvent: "BOOKING_CREATED", payload: { uid: "x", attendees: [] } })).toBeNull();
  });
});
