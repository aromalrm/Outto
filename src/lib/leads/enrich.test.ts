import { describe, expect, it } from "vitest";
import { apolloToPatch, hubspotSuppressionReason, sizeBand } from "./enrich";

describe("apolloToPatch", () => {
  it("maps person and organization", () => {
    const { lead, company } = apolloToPatch({
      id: "a1",
      title: " VP Sales ",
      email: "Jane@Acme.io",
      email_status: "verified",
      linkedin_url: "http://www.linkedin.com/in/JaneDoe",
      city: "London",
      country: "United Kingdom",
      organization: { name: "Acme", primary_domain: "acme.io", industry: "software", estimated_num_employees: 120, latest_funding_stage: "Series B" },
    });
    expect(lead).toEqual({
      email: "jane@acme.io",
      email_status: "verified",
      title: "VP Sales",
      linkedin_url: "https://www.linkedin.com/in/janedoe",
      location: "London, United Kingdom",
      timezone: null,
      apollo_id: "a1",
    });
    expect(company).toMatchObject({ domain: "acme.io", size: "51-200", funding: "Series B" });
  });

  it("drops bounced emails", () => {
    expect(apolloToPatch({ email: "x@y.io", email_status: "bounced" }).lead).toMatchObject({ email: null, email_status: null });
  });
});

describe("sizeBand", () => {
  it.each([[null, null], [7, "1-10"], [10, "1-10"], [11, "11-50"], [999, "501-1000"], [20000, "10001+"]])("%s", (n, b) =>
    expect(sizeBand(n as number | null)).toBe(b),
  );
});

describe("hubspotSuppressionReason", () => {
  it("suppresses customers and open opportunities only", () => {
    expect(hubspotSuppressionReason("customer")).toBe("existing_customer");
    expect(hubspotSuppressionReason("opportunity")).toBe("open_deal");
    expect(hubspotSuppressionReason("lead")).toBeNull();
    expect(hubspotSuppressionReason(undefined)).toBeNull();
  });
});
