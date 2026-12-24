import { describe, expect, it } from "vitest";
import { inkOn, isAppHost, normalizeHostname } from "./host";

describe("brand hosts", () => {
  it("knows Outto's own hosts", () => {
    expect(isAppHost("app.outto.io", "https://app.outto.io")).toBe(true);
    expect(isAppHost("outto-abc.vercel.app", "https://app.outto.io")).toBe(true);
    expect(isAppHost("localhost:3000", "http://localhost:3000")).toBe(true);
    expect(isAppHost("app.agency.com", "https://app.outto.io")).toBe(false);
  });
  it("cleans hostnames people paste", () => {
    expect(normalizeHostname("https://App.Agency.com/sign-in")).toBe("app.agency.com");
    expect(normalizeHostname("outreach.agency.co.uk.")).toBe("outreach.agency.co.uk");
    expect(normalizeHostname("agency")).toBeNull();
    expect(normalizeHostname("bad_host.com")).toBeNull();
  });
  it("picks readable text on the accent", () => {
    expect(inkOn("#ffffff")).toBe("#060606");
    expect(inkOn("#1d4ed8")).toBe("#fefefe");
    expect(inkOn("#facc15")).toBe("#060606");
  });
});
