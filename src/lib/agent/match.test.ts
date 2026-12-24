import { describe, expect, it } from "vitest";
import { findRoute, matchPath } from "./match";

describe("REST routing", () => {
  it("matches params", () => {
    expect(matchPath("/campaigns/{campaign_id}/launch", "/campaigns/abc/launch")).toEqual({ campaign_id: "abc" });
    expect(matchPath("/campaigns/{campaign_id}", "/campaigns/abc/launch")).toBeNull();
    expect(matchPath("/leads", "/leads/")).toEqual({});
  });
  it("prefers literal segments and reports wrong methods", () => {
    const routes = [
      { method: "GET", path: "/leads/{lead_id}" },
      { method: "POST", path: "/leads/enrich/apollo" },
      { method: "POST", path: "/leads" },
    ];
    expect(findRoute(routes, "GET", "/leads/123")).toMatchObject({ route: routes[0], params: { lead_id: "123" } });
    expect(findRoute(routes, "POST", "/leads")).toMatchObject({ route: routes[2] });
    expect(findRoute(routes, "DELETE", "/leads")).toBe("method");
    expect(findRoute(routes, "GET", "/nope")).toBeNull();
  });
});
