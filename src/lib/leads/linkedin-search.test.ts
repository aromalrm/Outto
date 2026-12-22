import { describe, expect, it } from "vitest";
import { detectSearchApi, searchItemToLead, senderSupports } from "./linkedin-search";

describe("detectSearchApi", () => {
  it.each([
    ["https://www.linkedin.com/search/results/people/?keywords=cto", "classic"],
    ["https://www.linkedin.com/sales/search/people?query=(filters%3AList())", "sales_navigator"],
    ["https://www.linkedin.com/sales/lists/people/123", "sales_navigator"],
    ["https://www.linkedin.com/talent/search?searchContextId=1", "recruiter"],
    ["https://www.linkedin.com/in/someone", null],
    ["https://evil.com/sales/search/people", null],
    ["not a url", null],
  ])("%s", (url, api) => expect(detectSearchApi(url)).toBe(api));
});

describe("senderSupports", () => {
  it("needs the matching plan for premium searches", () => {
    expect(senderSupports("linkedin_classic", "classic")).toBe(true);
    expect(senderSupports("linkedin_classic", "sales_navigator")).toBe(false);
    expect(senderSupports("linkedin_sales_nav", "sales_navigator")).toBe(true);
  });
});

describe("searchItemToLead", () => {
  it("maps a classic result", () => {
    expect(
      searchItemToLead({
        type: "PEOPLE",
        id: "ACoAAB123",
        name: "Jane Doe",
        public_identifier: "JaneDoe",
        headline: "Head of Growth at Acme",
        location: "London",
        network_distance: "DISTANCE_2",
      }),
    ).toMatchObject({
      full_name: "Jane Doe",
      first_name: "Jane",
      title: "Head of Growth at Acme",
      linkedin_url: "https://www.linkedin.com/in/janedoe",
      linkedin_provider_id: "ACoAAB123",
      properties: { network_distance: "2" },
    });
  });

  it("uses the current position from Sales Navigator and keeps id-only results", () => {
    expect(
      searchItemToLead({
        id: "ACwAAXyZ",
        first_name: "Sam",
        last_name: "Lee",
        current_positions: [{ company: "Beta", role: "Founder" }],
      }),
    ).toMatchObject({ full_name: "Sam Lee", title: "Founder", company_name: "Beta", linkedin_url: null, linkedin_provider_id: "ACwAAXyZ" });
  });

  it("drops anonymous members' placeholder name and non-people", () => {
    expect(searchItemToLead({ id: "ACo1", name: "LinkedIn Member" })?.full_name).toBeNull();
    expect(searchItemToLead({ type: "COMPANY", id: "1" })).toBeNull();
    expect(searchItemToLead({ name: "No id" })).toBeNull();
  });
});
