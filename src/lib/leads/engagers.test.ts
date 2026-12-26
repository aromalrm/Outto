import { describe, expect, it } from "vitest";
import { commentToLead, dedupeLeads, parsePostUrl, reactionToLead } from "./engagers";
import { buildSearchParams, describe as describeSearch, isEmpty, parameterType } from "./find-leads";

describe("parsePostUrl", () => {
  it("reads the activity id from a shared post URL", () => {
    expect(parsePostUrl("https://www.linkedin.com/posts/unipile_nocode-automation-activity-7332661864792854528-hcGT?utm_source=x")).toBe(
      "7332661864792854528",
    );
  });
  it("keeps the urn for ugcPost and share ids", () => {
    expect(parsePostUrl("https://www.linkedin.com/posts/acme-ugcPost-7336013677930006817-6jfq")).toBe("urn:li:ugcPost:7336013677930006817");
    expect(parsePostUrl("https://linkedin.com/posts/acme-share-7336013677930006817-6jfq")).toBe("urn:li:share:7336013677930006817");
  });
  it("reads feed update URLs, encoded or not", () => {
    expect(parsePostUrl("https://www.linkedin.com/feed/update/urn:li:activity:7332661864792854528/")).toBe("7332661864792854528");
    expect(parsePostUrl("https://www.linkedin.com/feed/update/urn%3Ali%3AugcPost%3A7336013677930006817")).toBe("urn:li:ugcPost:7336013677930006817");
  });
  it("refuses other sites and pages", () => {
    expect(parsePostUrl("https://evil.example/posts/x-activity-7332661864792854528-a")).toBeNull();
    expect(parsePostUrl("https://www.linkedin.com/in/someone")).toBeNull();
    expect(parsePostUrl("not a url")).toBeNull();
  });
});

describe("engagers as leads", () => {
  it("turns a reaction into a lead, keeping the member id out of the URL", () => {
    const lead = reactionToLead({
      value: "LIKE",
      author: {
        id: "ACoAAAdHsOUBYtAunOfY0wJIbiwgewolov5X55M",
        name: "Piyush Narwani",
        headline: "Co-Founder",
        profile_url: "https://www.linkedin.com/in/ACoAAAdHsOUBYtAunOfY0wJIbiwgewolov5X55M",
        network_distance: "SECOND_DEGREE",
        type: "INDIVIDUAL",
      },
    });
    expect(lead).toMatchObject({
      full_name: "Piyush Narwani",
      first_name: "Piyush",
      linkedin_url: null,
      linkedin_provider_id: "ACoAAAdHsOUBYtAunOfY0wJIbiwgewolov5X55M",
      title: "Co-Founder",
      properties: { engaged: "reacted (like)", network_distance: "SECOND" },
    });
  });
  it("uses a public profile URL when there is one", () => {
    const lead = reactionToLead({ author: { name: "Ann Lee", profile_url: "https://www.linkedin.com/in/Ann-Lee/", type: "INDIVIDUAL" } });
    expect(lead?.linkedin_url).toBe("https://www.linkedin.com/in/ann-lee");
  });
  it("leaves out companies and reactions with no profile", () => {
    expect(reactionToLead({ author: { name: "Acme", profile_url: "https://www.linkedin.com/company/acme", type: "COMPANY" } })).toBeNull();
    expect(reactionToLead({ author: { name: "No one" } })).toBeNull();
    expect(reactionToLead({})).toBeNull();
  });
  it("keeps the comment text for personalisation", () => {
    const lead = commentToLead({
      text: "  Great   point ",
      author: "Kamil Debbagh",
      author_details: { id: "ACoAACxgkaYBcqySPzUbuxjwSVmdsh6v0LR5QLI", headline: "Founder", profile_url: null, network_distance: "DISTANCE_2" },
    });
    expect(lead?.properties).toEqual({ engaged: "commented", network_distance: "2", comment: "Great point" });
  });
  it("keeps one row per person, preferring the comment", () => {
    const id = "ACoAACxgkaYBcqySPzUbuxjwSVmdsh6v0LR5QLI";
    const r = reactionToLead({ author: { id, name: "K D", type: "INDIVIDUAL" } })!;
    const c = commentToLead({ text: "hi", author: "K D", author_details: { id } })!;
    expect(dedupeLeads([r, c])).toEqual([c]);
  });
});

describe("Find Leads search", () => {
  const f = {
    keywords: " saas ",
    title: "Head of Sales",
    locations: [{ id: "102277331", name: "San Francisco" }],
    industries: [{ id: "4", name: "Software" }],
    network: [2, 1, 2] as (1 | 2 | 3)[],
    seniority: ["director" as const],
    headcount: ["51-200" as const],
    postedRecently: true,
  };
  it("builds a regular LinkedIn search", () => {
    expect(buildSearchParams("classic", f)).toEqual({
      keywords: "saas",
      advanced_keywords: { title: "Head of Sales" },
      location: ["102277331"],
      industry: ["4"],
      network_distance: [1, 2],
    });
  });
  it("builds a Sales Navigator search with its extra filters", () => {
    expect(buildSearchParams("sales_navigator", f)).toEqual({
      keywords: "saas",
      role: { include: ["Head of Sales"] },
      location: { include: ["102277331"] },
      industry: { include: ["4"] },
      network_distance: [1, 2],
      seniority: { include: ["director"] },
      company_headcount: [{ min: 51, max: 200 }],
      posted_on_linkedin: true,
    });
  });
  it("knows an empty search and names a search", () => {
    expect(isEmpty({ keywords: "  ", network: [1] })).toBe(true);
    expect(isEmpty({ title: "CTO" })).toBe(false);
    expect(describeSearch(f)).toBe("Head of Sales · saas · San Francisco · Software");
  });
  it("looks locations up as regions on Sales Navigator", () => {
    expect(parameterType("sales_navigator", "location")).toEqual({ type: "REGION", service: "SALES_NAVIGATOR" });
    expect(parameterType("classic", "location")).toEqual({ type: "LOCATION", service: "CLASSIC" });
  });
});
