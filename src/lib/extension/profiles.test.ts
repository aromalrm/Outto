import { describe, expect, it } from "vitest";
import { profilesToLeads } from "./profiles";

describe("profilesToLeads", () => {
  it("keeps one row per real profile and cleans names", () => {
    const rows = profilesToLeads(
      [
        { linkedin_url: "https://www.linkedin.com/in/jane-doe-123/?miniProfileUrn=x", full_name: "  Jane   Doe ", headline: "VP Sales at Acme" },
        { linkedin_url: "https://linkedin.com/in/jane-doe-123", full_name: "Jane Doe" },
        { linkedin_url: "https://www.linkedin.com/company/acme/", full_name: "Acme" },
        { linkedin_url: "https://www.linkedin.com/in/ACoAAB123", full_name: "LinkedIn Member" },
      ],
      "https://www.linkedin.com/feed/update/urn:li:activity:1/",
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ full_name: "Jane Doe", first_name: "Jane", last_name: "Doe", title: "VP Sales at Acme" });
    expect(rows[0].properties.found_on).toContain("activity");
    expect(rows[1].full_name).toBeNull();
  });
});
