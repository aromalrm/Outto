import { describe, expect, it } from "vitest";
import { leadVars, parseTemplate, renderTemplate } from "./template";

describe("templates", () => {
  it("renders values and fallbacks, reports missing", () => {
    const r = renderTemplate("Hi {{first_name|there}}, saw {{ company }}'s news. {{title}}", { company: "Acme" });
    expect(r.text).toBe("Hi there, saw Acme's news.");
    expect(r.missing).toEqual(["title"]);
  });

  it("finds unknown variables and ones without fallback", () => {
    expect(parseTemplate("{{first_name}} {{favourite_colour|blue}} {{company|your team}}")).toEqual({
      used: ["first_name", "favourite_colour", "company"],
      unknown: ["favourite_colour"],
      withoutFallback: ["first_name"],
    });
  });

  it("builds variables from a lead and sender", () => {
    expect(leadVars({ full_name: "Jane Doe", company: { name: "Acme" } }, { full_name: "Aromal R" })).toMatchObject({
      first_name: "Jane",
      company: "Acme",
      sender_first_name: "Aromal",
    });
  });
});
