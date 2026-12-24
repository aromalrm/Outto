import "server-only";
import { env, vercelDomainsConfigured } from "@/lib/env";

/** The few Vercel REST calls custom domains need. Docs: https://vercel.com/docs/rest-api */

export class VercelError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export type DnsRecord = { type: string; name: string; value: string; why: string };
export type DomainState = { verified: boolean; misconfigured: boolean; records: DnsRecord[] };

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!vercelDomainsConfigured) throw new VercelError(0, "not_configured", "Custom domains need VERCEL_API_TOKEN and VERCEL_PROJECT_ID on the deployment.");
  const url = new URL(`https://api.vercel.com${path}`);
  if (env.vercelTeamId) url.searchParams.set("teamId", env.vercelTeamId);
  const res = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${env.vercelToken}`, "content-type": "application/json", ...init.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } } & T;
  if (!res.ok) throw new VercelError(res.status, body.error?.code ?? "error", body.error?.message ?? `Vercel ${res.status}`);
  return body;
}

const project = () => encodeURIComponent(env.vercelProjectId);
const enc = encodeURIComponent;

type ProjectDomain = { name: string; apexName: string; verified: boolean; verification?: { type: string; domain: string; value: string; reason: string }[] };
type DomainConfig = { misconfigured: boolean; recommendedIPv4?: { rank: number; value: string[] }[]; recommendedCNAME?: { rank: number; value: string }[] };

/** What the domain's DNS should hold: Vercel's ownership challenge if any, then where to point it. */
function recordsFor(d: ProjectDomain, cfg: DomainConfig | null): DnsRecord[] {
  const out: DnsRecord[] = (d.verification ?? []).map((v) => ({ type: v.type, name: v.domain, value: v.value, why: "Proves you own the domain" }));
  const apex = d.name === d.apexName;
  if (apex) {
    const ip = cfg?.recommendedIPv4?.sort((a, b) => a.rank - b.rank)[0]?.value[0] ?? "76.76.21.21";
    out.push({ type: "A", name: "@", value: ip, why: "Points the domain at Outto" });
  } else {
    const cname = cfg?.recommendedCNAME?.sort((a, b) => a.rank - b.rank)[0]?.value ?? "cname.vercel-dns.com";
    out.push({ type: "CNAME", name: d.name.slice(0, -d.apexName.length - 1), value: cname.replace(/\.$/, ""), why: "Points the domain at Outto" });
  }
  return out;
}

async function stateOf(d: ProjectDomain): Promise<DomainState> {
  const cfg = await call<DomainConfig>(`/v6/domains/${enc(d.name)}/config`).catch(() => null);
  return { verified: d.verified, misconfigured: cfg?.misconfigured ?? true, records: recordsFor(d, cfg) };
}

export async function addDomain(name: string): Promise<DomainState> {
  try {
    return await stateOf(await call<ProjectDomain>(`/v10/projects/${project()}/domains`, { method: "POST", body: JSON.stringify({ name }) }));
  } catch (err) {
    // already on this project (e.g. added again after a failed save): carry on with it
    if (err instanceof VercelError && err.status === 409 && err.code === "domain_already_in_use") throw new VercelError(409, err.code, "That domain is already used by another Vercel project.");
    if (err instanceof VercelError && err.status === 409) return checkDomain(name);
    throw err;
  }
}

/** Asks Vercel to check the ownership challenge (if any) and reports where the DNS stands. */
export async function checkDomain(name: string): Promise<DomainState> {
  let d = await call<ProjectDomain>(`/v9/projects/${project()}/domains/${enc(name)}`);
  if (!d.verified) d = await call<ProjectDomain>(`/v9/projects/${project()}/domains/${enc(name)}/verify`, { method: "POST" }).catch(() => d);
  return stateOf(d);
}

export async function removeDomain(name: string) {
  try {
    await call(`/v9/projects/${project()}/domains/${enc(name)}`, { method: "DELETE" });
  } catch (err) {
    if (err instanceof VercelError && err.status === 404) return;
    throw err;
  }
}
