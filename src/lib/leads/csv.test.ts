import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { guessMapping, toLeadInput } from "./normalize";

const CSV = `First Name,Last Name,Title,Company,Company Website,Email,Person Linkedin Url,City,Seniority
Jane,Doe,"VP Sales, EMEA",Acme Inc,https://acme.io,jane@acme.io,http://www.linkedin.com/in/janedoe,London,VP
Sam,Lee,Founder,Beta,,,linkedin.com/in/samlee/,,Owner
,,,,,,,,
Nope,Person,CTO,Gamma,gamma.dev,not-an-email,,Berlin,CXO
`;

describe("CSV export end to end", () => {
  const res = Papa.parse<Record<string, string>>(CSV, { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim() });
  const mapping = guessMapping(res.meta.fields!);
  const leads = res.data.map((r) => toLeadInput(r, mapping));

  it("maps an Apollo-style header row", () => {
    expect(mapping).toMatchObject({
      "First Name": "first_name",
      Title: "title",
      Company: "company_name",
      "Company Website": "company_domain",
      Email: "email",
      "Person Linkedin Url": "linkedin_url",
      City: "location",
      Seniority: "property",
    });
  });

  it("keeps quoted commas, skips blank and unusable rows", () => {
    expect(res.data).toHaveLength(3);
    expect(leads[0]).toMatchObject({ full_name: "Jane Doe", title: "VP Sales, EMEA", company_domain: "acme.io", properties: { Seniority: "VP" } });
    expect(leads[1]).toMatchObject({ full_name: "Sam Lee", email: null, linkedin_url: "https://www.linkedin.com/in/samlee" });
    expect(leads[2]).toBeNull();
  });
});
