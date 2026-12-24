import { describe, expect, it } from "vitest";
import { guessMapping, normalizeDomain, normalizeEmail, normalizeLinkedinUrl, toLeadInput } from "./normalize";

describe("normalizeLinkedinUrl", () => {
  it.each([
    ["https://www.linkedin.com/in/Jane-Doe-123/", "https://www.linkedin.com/in/jane-doe-123"],
    ["linkedin.com/in/jane-doe?utm=x", "https://www.linkedin.com/in/jane-doe"],
    ["http://uk.linkedin.com/in/jane/details/experience", "https://www.linkedin.com/in/jane"],
    ["https://www.linkedin.com/in/j%C3%B6rg", "https://www.linkedin.com/in/j%C3%B6rg"],
  ])("%s", (input, out) => expect(normalizeLinkedinUrl(input)).toBe(out));

  it.each(["https://www.linkedin.com/company/acme", "https://example.com/in/jane", "", "not a url", null])(
    "rejects %s",
    (input) => expect(normalizeLinkedinUrl(input)).toBeNull(),
  );
});

describe("normalizeEmail", () => {
  it("lowercases and strips names", () => {
    expect(normalizeEmail(" Jane Doe <Jane@Acme.IO> ")).toBe("jane@acme.io");
    expect(normalizeEmail("mailto:sam@acme.com")).toBe("sam@acme.com");
  });
  it("rejects junk", () => {
    expect(normalizeEmail("n/a")).toBeNull();
    expect(normalizeEmail("jane@acme")).toBeNull();
  });
});

describe("normalizeDomain", () => {
  it("handles urls and emails", () => {
    expect(normalizeDomain("https://www.Acme.io/about")).toBe("acme.io");
    expect(normalizeDomain("jane@acme.io")).toBe("acme.io");
  });
  it("ignores free mail", () => expect(normalizeDomain("jane@gmail.com")).toBeNull());
});

describe("guessMapping + toLeadInput", () => {
  const headers = ["First Name", "Last Name", "Email Address", "Company", "Website", "Job Title", "LinkedIn URL", "Notes"];
  const mapping = guessMapping(headers);

  it("maps common headers", () => {
    expect(mapping).toEqual({
      "First Name": "first_name",
      "Last Name": "last_name",
      "Email Address": "email",
      Company: "company_name",
      Website: "company_domain",
      "Job Title": "title",
      "LinkedIn URL": "linkedin_url",
      Notes: "property",
    });
  });

  it("builds a lead and keeps extra columns as properties", () => {
    const lead = toLeadInput(
      {
        "First Name": "Jane",
        "Last Name": "Doe",
        "Email Address": "JANE@acme.io",
        Company: "Acme",
        Website: "",
        "Job Title": "Head of Growth",
        "LinkedIn URL": "linkedin.com/in/janedoe",
        Notes: "met at SaaStr",
      },
      mapping,
    );
    expect(lead).toMatchObject({
      full_name: "Jane Doe",
      email: "jane@acme.io",
      linkedin_url: "https://www.linkedin.com/in/janedoe",
      company_domain: "acme.io",
      properties: { Notes: "met at SaaStr" },
    });
  });

  it("drops rows without email or LinkedIn", () => {
    expect(toLeadInput({ "First Name": "No", "Email Address": "nope" }, mapping)).toBeNull();
  });
});
