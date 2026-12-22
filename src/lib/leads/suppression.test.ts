import { describe, expect, it } from "vitest";
import { detectTarget, parseBulk } from "./suppression";

describe("detectTarget", () => {
  it.each([
    ["Jane@Acme.io", { email: "jane@acme.io" }],
    ["https://acme.io/pricing", { domain: "acme.io" }],
    ["@acme.io", { domain: "acme.io" }],
    ["www.linkedin.com/in/JaneDoe/", { linkedin_url: "https://www.linkedin.com/in/janedoe" }],
  ])("%s", (v, out) => expect(detectTarget(v)).toEqual(out));

  it("rejects free-mail domains and company pages", () => {
    expect(detectTarget("gmail.com")).toBeNull();
    expect(detectTarget("https://www.linkedin.com/company/acme")).toBeNull();
  });
});

describe("parseBulk", () => {
  it("splits on newlines and commas, dedupes, reports junk", () => {
    const { targets, invalid } = parseBulk("a@x.io, A@x.io\nx.io\n\nhello world");
    expect(targets).toEqual([{ email: "a@x.io" }, { domain: "x.io" }]);
    expect(invalid).toEqual(["hello world"]);
  });
});
