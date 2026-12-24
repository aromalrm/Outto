import { describe, expect, it } from "vitest";
import { findPublicIdentifier, firstLine, pageKind, profileUrl } from "./linkedin";

describe("extension page helpers", () => {
  it("reads profile links", () => {
    expect(profileUrl("/in/Jane-Doe-1/?miniProfileUrn=abc")).toBe("https://www.linkedin.com/in/jane-doe-1");
    expect(profileUrl("https://www.linkedin.com/in/j%C3%A9r%C3%B4me/")).toBe("https://www.linkedin.com/in/j%C3%A9r%C3%B4me");
    expect(profileUrl("/company/acme/")).toBeNull();
    expect(profileUrl("https://evil.example/in/jane")).toBeNull();
  });
  it("tells pages apart", () => {
    expect(pageKind("https://www.linkedin.com/in/jane/")).toBe("profile");
    expect(pageKind("https://www.linkedin.com/in/jane/details/experience/")).toBe("other");
    expect(pageKind("https://www.linkedin.com/search/results/people/?keywords=cto")).toBe("search");
    expect(pageKind("https://www.linkedin.com/sales/search/people?query=x")).toBe("sales_search");
    expect(pageKind("https://www.linkedin.com/feed/update/urn:li:activity:1/")).toBe("other");
  });
  it("takes the first line and finds the member id", () => {
    expect(firstLine("\n  Jane  Doe \nView profile")).toBe("Jane Doe");
    expect(
      findPublicIdentifier({
        data: {},
        included: [{ $type: "x" }, { publicIdentifier: "jane-doe" }],
      }),
    ).toBe("jane-doe");
    expect(findPublicIdentifier({ miniProfile: { publicIdentifier: "a" } })).toBe("a");
    expect(findPublicIdentifier(null)).toBeNull();
  });
});
