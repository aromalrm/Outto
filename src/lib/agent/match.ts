/** Matches a request path against "/campaigns/{campaign_id}/launch"-style patterns. Pure. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const a = path.split("/").filter(Boolean);
  if (p.length !== a.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    const m = /^\{(\w+)\}$/.exec(p[i]);
    if (m) params[m[1]] = decodeURIComponent(a[i]);
    else if (p[i] !== a[i]) return null;
  }
  return params;
}

/** The most specific pattern wins: fewer {params} first ("/leads/enrich/apollo" beats "/leads/{id}"). */
export function findRoute<T extends { method: string; path: string }>(routes: T[], method: string, path: string) {
  const hits = routes
    .map((r) => ({ r, params: r.method === method ? matchPath(r.path, path) : null }))
    .filter((x): x is { r: T; params: Record<string, string> } => x.params !== null)
    .sort((x, y) => Object.keys(x.params).length - Object.keys(y.params).length);
  if (hits[0]) return { route: hits[0].r, params: hits[0].params };
  const other = routes.some((r) => r.method !== method && matchPath(r.path, path));
  return other ? ("method" as const) : null;
}
