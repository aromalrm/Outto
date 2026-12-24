import { describe, expect, it } from "vitest";
import { clayPatch, isClayWebhookUrl, keyOf, resultLeadId } from "./map";

const lead = { id: "1", full_name: "Ana Diaz", first_name: "Ana", last_name: "Diaz", title: "CTO", email: null, linkedin_url: null, location: null, properties: { source_note: "x" } };

describe("clay", () => {
  it("accepts only Clay webhook URLs", () => {
    expect(isClayWebhookUrl("https://api.clay.com/v3/sources/webhook/abc")).toBe(true);
    expect(isClayWebhookUrl("http://api.clay.com/x")).toBe(false);
    expect(isClayWebhookUrl("https://api.clay.com.evil.io/x")).toBe(false);
    expect(isClayWebhookUrl("https://user:pw@api.clay.com/x")).toBe(false);
    expect(isClayWebhookUrl("not a url")).toBe(false);
  });
  it("normalises column names", () => {
    expect(keyOf("Work Email")).toBe("work_email");
    expect(keyOf("companyHeadcount")).toBe("company_headcount");
    expect(keyOf(" Funding ($) ")).toBe("funding");
  });
  it("reads the lead id", () => {
    expect(resultLeadId({ outto_lead_id: "0F8FAD5B-D9CB-469F-A165-70867728950E" })).toBe("0f8fad5b-d9cb-469f-a165-70867728950e");
    expect(resultLeadId({ lead_id: "nope" })).toBeNull();
  });
  it("fills blanks only and keeps the rest as properties", () => {
    const r = clayPatch(lead, {
      outto_lead_id: "1",
      "Work Email": " Ana@Acme.io ",
      Title: "Chief Technology Officer",
      linkedin: "linkedin.com/in/ana-diaz",
      "Company Headcount": 120,
      Tags: ["a", "b"],
      empty: "",
    });
    expect(r.patch).toEqual({ email: "ana@acme.io", email_status: "unknown", linkedin_url: expect.stringContaining("linkedin.com/in/ana-diaz") });
    expect(r.properties).toEqual({ source_note: "x", clay_title: "Chief Technology Officer", company_headcount: "120", tags: '["a","b"]' });
  });
  it("puts a field that's already set into properties rather than overwriting", () => {
    const r = clayPatch({ ...lead, email: "old@acme.io" }, { email: "new@acme.io" });
    expect(r.patch).toEqual({});
    expect(r.properties).toMatchObject({ clay_email: "new@acme.io" });
  });
});
