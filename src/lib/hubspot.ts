import "server-only";
import { env } from "@/lib/env";

/** Minimal HubSpot CRM client (private app token). Docs: https://developers.hubspot.com/docs/api/crm */

export class HubspotError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Obj = { id: string; properties: Record<string, string | null> };

// HUBSPOT_DEFINED association type ids
const ASSOC = { noteToContact: 202, emailToContact: 198, dealToContact: 3 } as const;

async function call<T>(path: string, init: RequestInit = {}, retries = 2): Promise<T> {
  if (!env.hubspotToken) throw new HubspotError(0, "HUBSPOT_ACCESS_TOKEN is not set.");
  const res = await fetch(`https://api.hubapi.com${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.hubspotToken}`, "content-type": "application/json", ...init.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  // search is limited to a few requests a second: wait and try again
  if (res.status === 429 && retries > 0) {
    const wait = Math.min(10, Number(res.headers.get("retry-after")) || 1.5);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return call<T>(path, init, retries - 1);
  }
  if (!res.ok) throw new HubspotError(res.status, `HubSpot ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

async function search(object: "contacts" | "companies", property: string, values: string[], props: string[]) {
  const r = await call<{ results?: Obj[] }>(`/crm/v3/objects/${object}/search`, {
    method: "POST",
    body: JSON.stringify({ filterGroups: [{ filters: [{ propertyName: property, operator: "IN", values }] }], properties: props, limit: 100 }),
  });
  return r.results ?? [];
}

/** Contacts by email (max 100 per call). */
export function hubspotContactsByEmail(emails: string[]) {
  return search("contacts", "email", emails, ["email", "lifecyclestage", "hs_lead_status"]);
}

/** Companies by domain (max 100 per call). */
export function hubspotCompaniesByDomain(domains: string[]) {
  return search("companies", "domain", domains, ["domain", "lifecyclestage", "name"]);
}

export function getContact(id: string, props: string[]) {
  return call<Obj>(`/crm/v3/objects/contacts/${encodeURIComponent(id)}?properties=${props.map(encodeURIComponent).join(",")}`);
}

/** Contacts with this first and last name (for leads with no email). */
export async function hubspotContactsByName(firstname: string, lastname: string) {
  const r = await call<{ results?: Obj[] }>("/crm/v3/objects/contacts/search", {
    method: "POST",
    body: JSON.stringify({
      filterGroups: [{ filters: [{ propertyName: "firstname", operator: "EQ", value: firstname }, { propertyName: "lastname", operator: "EQ", value: lastname }] }],
      properties: ["firstname", "lastname", "company", "email"],
      limit: 20,
    }),
  });
  return r.results ?? [];
}

export function createContact(properties: Record<string, string>) {
  return call<Obj>("/crm/v3/objects/contacts", { method: "POST", body: JSON.stringify({ properties }) });
}

export function updateContact(id: string, properties: Record<string, string>) {
  return call<Obj>(`/crm/v3/objects/contacts/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ properties }) });
}

const toContact = (contactId: string, typeId: number) => [
  { to: { id: contactId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: typeId }] },
];

/**
 * An engagement already on the contact at exactly this time: after a timeout the first create may
 * have gone through, so a retry looks before creating another. Null when none, or the search fails.
 */
export async function findEngagement(kind: "notes" | "emails", contactId: string, at: string): Promise<string | null> {
  try {
    const r = await call<{ results?: Obj[] }>(`/crm/v3/objects/${kind}/search`, {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [
          {
            filters: [
              { propertyName: "associations.contact", operator: "EQ", value: contactId },
              { propertyName: "hs_timestamp", operator: "EQ", value: String(new Date(at).getTime()) },
            ],
          },
        ],
        properties: ["hs_timestamp"],
        limit: 1,
      }),
    });
    return r.results?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

/** A note on the contact's timeline (LinkedIn activity, meetings). `html` is the note body. */
export function createNote(o: { contactId: string; html: string; at: string }) {
  return call<Obj>("/crm/v3/objects/notes", {
    method: "POST",
    body: JSON.stringify({ properties: { hs_timestamp: o.at, hs_note_body: o.html }, associations: toContact(o.contactId, ASSOC.noteToContact) }),
  });
}

/** An email engagement on the contact's timeline. */
export function createEmail(o: {
  contactId: string;
  at: string;
  direction: "outgoing" | "incoming";
  subject: string | null;
  text: string;
  from: { email: string | null; name?: string | null };
  to: { email: string | null; name?: string | null };
}) {
  const person = (p: { email: string | null; name?: string | null }) => ({ email: p.email ?? "", firstName: p.name ?? "" });
  return call<Obj>("/crm/v3/objects/emails", {
    method: "POST",
    body: JSON.stringify({
      properties: {
        hs_timestamp: o.at,
        hs_email_direction: o.direction === "outgoing" ? "EMAIL" : "INCOMING_EMAIL",
        hs_email_status: "SENT",
        hs_email_subject: o.subject ?? "",
        hs_email_text: o.text,
        hs_email_headers: JSON.stringify({ from: person(o.from), to: [person(o.to)] }),
      },
      associations: toContact(o.contactId, ASSOC.emailToContact),
    }),
  });
}

export function createDeal(o: { contactId: string; name: string; pipeline: string; stage: string }) {
  return call<Obj>("/crm/v3/objects/deals", {
    method: "POST",
    body: JSON.stringify({
      properties: { dealname: o.name, pipeline: o.pipeline, dealstage: o.stage },
      associations: toContact(o.contactId, ASSOC.dealToContact),
    }),
  });
}

/** Contact ids (of those given, max 100) that have at least one deal that isn't closed, with that deal. */
export async function contactsWithOpenDeals(contactIds: string[]): Promise<Map<string, { id: string; name: string }>> {
  const open = new Map<string, { id: string; name: string }>();
  if (!contactIds.length) return open;
  const assoc = await call<{ results?: { from: { id: string }; to: { toObjectId: number | string }[] }[] }>(
    "/crm/v4/associations/contacts/deals/batch/read",
    { method: "POST", body: JSON.stringify({ inputs: contactIds.map((id) => ({ id })) }) },
  );
  const dealToContacts = new Map<string, string[]>();
  for (const r of assoc.results ?? []) {
    for (const t of r.to ?? []) {
      const d = String(t.toObjectId);
      dealToContacts.set(d, [...(dealToContacts.get(d) ?? []), r.from.id]);
    }
  }
  const dealIds = [...dealToContacts.keys()];
  for (let i = 0; i < dealIds.length; i += 100) {
    const batch = await call<{ results?: Obj[] }>("/crm/v3/objects/deals/batch/read", {
      method: "POST",
      body: JSON.stringify({ properties: ["dealname", "hs_is_closed"], inputs: dealIds.slice(i, i + 100).map((id) => ({ id })) }),
    });
    for (const d of batch.results ?? []) {
      if (d.properties.hs_is_closed === "true") continue;
      for (const c of dealToContacts.get(d.id) ?? []) if (!open.has(c)) open.set(c, { id: d.id, name: d.properties.dealname ?? d.id });
    }
  }
  return open;
}
