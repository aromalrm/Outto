import "server-only";
import { env } from "@/lib/env";

type Obj = { id: string; properties: Record<string, string | null> };

async function search(object: "contacts" | "companies", property: string, values: string[], props: string[]) {
  if (!env.hubspotToken) throw new Error("HUBSPOT_ACCESS_TOKEN is not set.");
  const res = await fetch(`https://api.hubapi.com/crm/v3/objects/${object}/search`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.hubspotToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      filterGroups: [{ filters: [{ propertyName: property, operator: "IN", values }] }],
      properties: props,
      limit: 100,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HubSpot ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return ((await res.json()) as { results?: Obj[] }).results ?? [];
}

/** Contacts by email (max 100 per call). */
export function hubspotContactsByEmail(emails: string[]) {
  return search("contacts", "email", emails, ["email", "lifecyclestage"]);
}

/** Companies by domain (max 100 per call). */
export function hubspotCompaniesByDomain(domains: string[]) {
  return search("companies", "domain", domains, ["domain", "lifecyclestage", "name"]);
}
