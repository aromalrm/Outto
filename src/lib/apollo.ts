import "server-only";
import { env } from "@/lib/env";
import type { ApolloPerson } from "@/lib/leads/enrich";

export type ApolloMatchInput = {
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  email?: string | null;
  linkedin_url?: string | null;
  organization_name?: string | null;
  domain?: string | null;
};

/** Apollo bulk people match: up to 10 per request, results in input order (null when no match). */
export async function apolloBulkMatch(details: ApolloMatchInput[]): Promise<(ApolloPerson | null)[]> {
  if (!env.apolloApiKey) throw new Error("APOLLO_API_KEY is not set.");
  if (details.length > 10) throw new Error("Apollo bulk match takes at most 10 people.");
  const res = await fetch("https://api.apollo.io/api/v1/people/bulk_match?reveal_personal_emails=false", {
    method: "POST",
    headers: { "x-api-key": env.apolloApiKey, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ details }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Apollo ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  const json = (await res.json()) as { matches?: (ApolloPerson | null)[] };
  return details.map((_, i) => json.matches?.[i] ?? null);
}
