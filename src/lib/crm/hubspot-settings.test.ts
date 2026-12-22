import { describe, expect, it } from "vitest";
import { dealName, noteHtml, parseHubspotSettings, splitName } from "./hubspot-settings";

describe("hubspot settings", () => {
  it("fills defaults and survives bad input", () => {
    expect(parseHubspotSettings(null)).toMatchObject({ interested_status: "IN_PROGRESS", create_deal: false, contacts_without_email: true });
    expect(parseHubspotSettings({ interested_status: "NOPE" }).interested_status).toBe("IN_PROGRESS");
    expect(parseHubspotSettings({ interested_status: "", create_deal: true }).create_deal).toBe(true);
  });
  it("escapes note text and keeps line breaks", () => {
    const html = noteHtml({ title: "LinkedIn message sent", meta: ["via Sam", null, "Q1"], body: "Hi <Ana>\nthanks" });
    expect(html).toBe("<p><strong>LinkedIn message sent</strong></p><p>via Sam · Q1</p><p>Hi &lt;Ana&gt;<br>thanks</p>");
  });
  it("splits names", () => {
    expect(splitName("Ana María Ruiz")).toEqual({ firstname: "Ana", lastname: "María Ruiz" });
    expect(splitName("Ana", "A", null)).toEqual({ firstname: "A", lastname: "" });
    expect(splitName(null)).toEqual({ firstname: "", lastname: "" });
  });
  it("names deals after the company", () => {
    expect(dealName({ name: "Ana Ruiz", company: "Acme" }, "Q1 founders")).toBe("Acme (Q1 founders)");
    expect(dealName({ name: "Ana Ruiz" })).toBe("Ana Ruiz");
  });
});
