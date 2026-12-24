import { describe, expect, it } from "vitest";
import { pkceMatches, redirectAllowed, redirectUriProblem, resourceMatches, validChallenge } from "./core";

describe("oauth core", () => {
  it("checks PKCE with the RFC 7636 example", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    expect(validChallenge(challenge)).toBe(true);
    expect(pkceMatches(verifier, challenge)).toBe(true);
    expect(pkceMatches(verifier + "x", challenge)).toBe(false);
    expect(pkceMatches("short", challenge)).toBe(false);
  });
  it("accepts https, loopback http and app schemes as redirect URIs", () => {
    expect(redirectUriProblem("https://claude.ai/api/mcp/auth_callback")).toBeNull();
    expect(redirectUriProblem("http://localhost:6274/oauth/callback")).toBeNull();
    expect(redirectUriProblem("http://127.0.0.1/cb")).toBeNull();
    expect(redirectUriProblem("cursor://anysphere.cursor-retrieval/oauth/callback")).toBeNull();
    expect(redirectUriProblem("http://evil.example/cb")).not.toBeNull();
    expect(redirectUriProblem("javascript:alert(1)")).not.toBeNull();
    expect(redirectUriProblem("https://a.example/cb#x")).not.toBeNull();
  });
  it("matches redirects exactly, except the port of a loopback one", () => {
    const reg = ["https://claude.ai/cb", "http://127.0.0.1/callback"];
    expect(redirectAllowed(reg, "https://claude.ai/cb")).toBe(true);
    expect(redirectAllowed(reg, "https://claude.ai/cb2")).toBe(false);
    expect(redirectAllowed(reg, "https://claude.ai:444/cb")).toBe(false);
    expect(redirectAllowed(reg, "http://127.0.0.1:53121/callback")).toBe(true);
    expect(redirectAllowed(reg, "http://127.0.0.1:53121/other")).toBe(false);
    expect(redirectAllowed(reg, "http://localhost:53121/callback")).toBe(false);
  });
  it("accepts only this server as the resource", () => {
    expect(resourceMatches("https://app.outto.ai", undefined)).toBe(true);
    expect(resourceMatches("https://app.outto.ai", "https://app.outto.ai/api/mcp")).toBe(true);
    expect(resourceMatches("https://app.outto.ai", "https://app.outto.ai/api/mcp/")).toBe(true);
    expect(resourceMatches("https://app.outto.ai", "https://other.example/api/mcp")).toBe(false);
  });
});
