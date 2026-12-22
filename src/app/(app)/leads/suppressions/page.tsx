import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { PROTECTED_REASONS, REASON_LABEL, SUPPRESSION_REASONS, type SuppressionReason } from "@/lib/leads/suppression";
import { removeSuppression } from "@/lib/services/suppression-actions";
import { AddSuppressions } from "./add-form";
import { cn } from "@/lib/cn";

export const metadata = { title: "Suppressions · Outto" };

export default async function SuppressionsPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const [{ reason }, me] = await Promise.all([searchParams, requireUser()]);
  const filter = SUPPRESSION_REASONS.includes(reason as SuppressionReason) ? (reason as SuppressionReason) : undefined;
  const rows = await loadSuppressions(filter);

  return (
    <div className="max-w-[1100px]">
      <Link href="/leads" className="link text-[13px] text-muted">
        Leads
      </Link>
      <div className="mt-3">
        <PageHeader
          title="Suppressions"
          description="People, companies and profiles Outto never contacts. Checked on import and again before every send."
        />
      </div>

      <AddSuppressions />

      <div className="mt-10 flex flex-wrap gap-1 text-[13px]">
        <FilterLink href="/leads/suppressions" active={!filter} label="All" />
        {SUPPRESSION_REASONS.map((r) => (
          <FilterLink key={r} href={`/leads/suppressions?reason=${r}`} active={filter === r} label={REASON_LABEL[r]} />
        ))}
      </div>

      {!rows.length ? (
        <EmptyState title="No suppressions" body="Add existing customers, competitors and anyone who asked not to be contacted." />
      ) : (
        <table className="mt-4 w-full text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-muted">
              <th className="py-2 font-normal">Value</th>
              <th className="py-2 font-normal">Reason</th>
              <th className="py-2 font-normal">Source</th>
              <th className="py-2 font-normal">Expires</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((s) => {
              const lead = s.lead as unknown as { id: string; full_name: string | null } | null;
              const expired = s.expired;
              const locked = PROTECTED_REASONS.has(s.reason as SuppressionReason) && me.role !== "admin";
              return (
                <tr key={s.id} className={cn(expired && "text-faint")}>
                  <td className="py-2">
                    {lead ? (
                      <Link href={`/leads/${lead.id}`} className="link">
                        {lead.full_name ?? "Lead"}
                      </Link>
                    ) : (
                      <span className="font-mono text-[12px]">
                        {s.email ?? (s.domain ? `*@${s.domain}` : s.linkedin_url?.replace("https://www.linkedin.com/in/", "in/"))}
                      </span>
                    )}
                    {s.note && <div className="text-[12px] text-muted">{s.note}</div>}
                  </td>
                  <td className="py-2">
                    <Badge tone={PROTECTED_REASONS.has(s.reason as SuppressionReason) ? "solid" : "outline"}>
                      {REASON_LABEL[s.reason as SuppressionReason] ?? s.reason}
                    </Badge>
                  </td>
                  <td className="py-2 font-mono text-[11px] uppercase text-muted">{s.source ?? "—"}</td>
                  <td className="py-2 font-mono text-[12px] text-muted">
                    {s.expires_at ? (expired ? "expired" : new Date(s.expires_at).toLocaleDateString()) : "never"}
                  </td>
                  <td className="py-2 text-right">
                    {locked ? (
                      <span className="text-[12px] text-faint">Admin only</span>
                    ) : (
                      <form action={removeSuppression}>
                        <input type="hidden" name="id" value={s.id} />
                        <button className="link text-[12px]">Remove</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function FilterLink({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link href={href} className={cn("h-7 px-2.5 leading-7", active ? "bg-ink text-paper" : "bg-fill hover:bg-fill-2")}>
      {label}
    </Link>
  );
}

async function loadSuppressions(filter?: SuppressionReason) {
  const supabase = await createClient();
  let q = supabase
    .from("suppressions")
    .select("id, email, domain, linkedin_url, reason, source, note, expires_at, created_at, lead:leads(id, full_name)")
    .order("created_at", { ascending: false })
    .limit(500);
  if (filter) q = q.eq("reason", filter);
  const { data } = await q;
  const now = Date.now();
  return (data ?? []).map((s) => ({ ...s, expired: Boolean(s.expires_at && new Date(s.expires_at).getTime() < now) }));
}
