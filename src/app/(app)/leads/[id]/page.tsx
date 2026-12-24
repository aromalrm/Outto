import Link from "next/link";
import { notFound } from "next/navigation";
import { getLead } from "@/lib/services/leads";
import { Badge } from "@/components/ui/badge";
import { suppressLead, unsuppressLead } from "@/lib/services/suppression-actions";

export const metadata = { title: "Lead · Outto" };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await getLead(id);
  if (!data) notFound();
  const { lead, lists, events, suppressed, enrollments } = data;
  const company = lead.company as Record<string, string | null> | null;
  const props = Object.entries((lead.properties ?? {}) as Record<string, string>);

  return (
    <div className="max-w-[1000px]">
      <Link href="/leads" className="link text-[13px] text-muted">
        Leads
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="display flex items-center gap-3 text-[30px]">
            {lead.full_name ?? lead.email ?? "Unnamed lead"}
            {suppressed && <Badge tone="solid">Suppressed</Badge>}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {[lead.title, company?.name].filter(Boolean).join(" · ") || "No title or company yet"}
          </p>
        </div>
        <div className="flex gap-4 text-[13px]">
          {lead.linkedin_url && (
            <a href={lead.linkedin_url} target="_blank" rel="noreferrer" className="link">
              LinkedIn profile
            </a>
          )}
          {lead.email && (
            <a href={`mailto:${lead.email}`} className="link">
              Email
            </a>
          )}
          <form action={suppressed ? unsuppressLead : suppressLead}>
            <input type="hidden" name="lead_id" value={lead.id} />
            <input type="hidden" name="reason" value="manual" />
            <button className="link">{suppressed ? "Lift lead suppression" : "Suppress lead"}</button>
          </form>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <div className="space-y-8">
          <Section title="Details">
            <Rows
              rows={[
                ["Email", lead.email, lead.email_status],
                ["LinkedIn", lead.linkedin_url?.replace("https://www.linkedin.com/in/", "in/")],
                ["Location", lead.location],
                ["Timezone", lead.timezone],
                ["Source", lead.source],
                ["Added", new Date(lead.created_at).toLocaleDateString()],
                ["Last touched", lead.last_touched_at ? new Date(lead.last_touched_at).toLocaleString() : null],
              ]}
            />
          </Section>
          <Section title="Company">
            <Rows
              rows={[
                ["Name", company?.name],
                ["Domain", company?.domain],
                ["Industry", company?.industry],
                ["Size", company?.size],
                ["Funding", company?.funding],
              ]}
            />
          </Section>
          {props.length > 0 && (
            <Section title="Properties">
              <Rows rows={props.map(([k, v]) => [k, String(v)])} />
            </Section>
          )}
        </div>
        <div className="space-y-8">
          <Section title="Lists">
            {lists.length ? (
              <ul className="space-y-1 text-sm">
                {lists.map((m) => {
                  const list = m.list as unknown as { id: string; name: string } | null;
                  return list ? (
                    <li key={list.id}>
                      <Link href={`/leads?list=${list.id}`} className="link">
                        {list.name}
                      </Link>
                    </li>
                  ) : null;
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Not in any list.</p>
            )}
          </Section>
          <Section title="Campaigns">
            {enrollments.length ? (
              <ul className="space-y-1 text-sm">
                {enrollments.map((e) => {
                  const c = e.campaign as unknown as { id: string; name: string } | null;
                  return (
                    <li key={e.id} className="flex justify-between">
                      <span>{c?.name}</span>
                      <Badge tone="muted">{e.status}</Badge>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Not enrolled yet.</p>
            )}
          </Section>
          <Section title="Activity">
            {events.length ? (
              <ol className="space-y-2 text-[13px]">
                {events.map((e) => (
                  <li key={e.id} className="flex justify-between gap-4">
                    <span className="font-mono">{e.type}</span>
                    <span className="text-muted">{new Date(e.created_at).toLocaleString()}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted">No activity yet.</p>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 font-mono text-[11px] uppercase text-muted">{title}</h2>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: Array<[string, string | null | undefined, (string | null)?]> }) {
  return (
    <dl className="divide-y divide-line text-sm">
      {rows.map(([k, v, note]) => (
        <div key={k} className="flex justify-between gap-6 py-2">
          <dt className="text-muted">{k}</dt>
          <dd className="truncate text-right">
            {v ?? <span className="text-faint">—</span>}
            {note && <span className="ml-2 font-mono text-[11px] text-muted">{note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
