import { describe, expect, it } from "vitest";
import { dealName, matchContactByName, noteHtml, parseHubspotSettings, shouldSetLeadStatus, splitName } from "./hubspot-settings";

describe("hubspot settings", () => {
  it("fills defaults and survives bad input", () => {
    expect(parseHubspotSettings(null)).toMatchObject({ interested_status: "IN_PROGRESS", create_deal: false, contacts_without_email: false });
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
  it("keeps a lead status a rep moved on", () => {
    expect(shouldSetLeadStatus(null, "IN_PROGRESS")).toBe(true);
    expect(shouldSetLeadStatus("ATTEMPTED_TO_CONTACT", "IN_PROGRESS")).toBe(true);
    expect(shouldSetLeadStatus("OPEN_DEAL", "IN_PROGRESS")).toBe(false);
    expect(shouldSetLeadStatus("CONNECTED", "IN_PROGRESS")).toBe(false);
    expect(shouldSetLeadStatus("IN_PROGRESS", "IN_PROGRESS")).toBe(false);
    expect(shouldSetLeadStatus(null, "")).toBe(false);
  });
  it("matches contacts without email by name and company, never guessing", () => {
    const c = (id: string, firstname: string, lastname: string, company?: string) => ({ id, properties: { firstname, lastname, company } });
    const ana = { firstname: "Ana", lastname: "Ruiz", company: "Acme" };
    expect(matchContactByName(ana, [c("1", "ana", "ruiz", "ACME"), c("2", "Ana", "Ruiz", "Globex")])).toBe("1");
    expect(matchContactByName(ana, [c("1", "Ana", "Ruiz")])).toBe("1");
    expect(matchContactByName(ana, [c("1", "Ana", "Ruiz", "Globex")])).toBeNull();
    expect(matchContactByName(ana, [c("1", "Ana", "Ruiz", "Acme"), c("2", "Ana", "Ruiz", "Acme")])).toBe("ambiguous");
    expect(matchContactByName({ firstname: "Ana", lastname: "Ruiz" }, [c("1", "Ana", "Ruiz", "A"), c("2", "Ana", "Ruiz", "B")])).toBe("ambiguous");
    expect(matchContactByName(ana, [])).toBeNull();
  });
});
