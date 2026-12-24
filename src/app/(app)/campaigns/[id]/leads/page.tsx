import Link from "next/link";
import { notFound } from "next/navigation";
import { getCampaign, listEnrollments, listSendersForPicker } from "@/lib/services/campaigns";
import { listLists } from "@/lib/services/leads";
import { STEP_LABEL } from "@/lib/campaigns/steps";
import { EmptyState } from "@/components/app/page-header";
import { EnrollForm } from "./enroll-form";
import { EnrollmentTable } from "./enrollment-table";
import { cn } from "@/lib/cn";

// enrolling a list runs the HubSpot check first, which can take a while for big lists
export const maxDuration = 300;

export const metadata = { title: "Campaign leads · Outto" };

const FILTERS = [
  ["", "All"],
  ["live", "In progress"],
  ["completed", "Finished"],
  ["stopped", "Stopped"],
  ["failed", "Failed"],
] as const;

export default async function CampaignLeadsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const status = FILTERS.some(([k]) => k === sp.status) ? sp.status : undefined;
  const [c, lists, senders, enr] = await Promise.all([
    getCampaign(id),
    listLists(),
    listSendersForPicker(),
    listEnrollments(id, { status, page: Number(sp.page) || 1 }),
  ]);
  if (!c) notFound();
  const ownerOf = new Map(senders.map((s) => [s.id, s.owner]));

  const rows = enr.rows.map((e) => ({
    id: e.id,
    status: e.status,
    lead: e.lead ? { id: e.lead.id, name: e.lead.full_name ?? "Unnamed", sub: [e.lead.title, e.lead.company?.name].filter(Boolean).join(" · ") } : null,
    owner: ownerOf.get(e.sender_id ?? e.email_sender_id ?? "") ?? "—",
    step: c.steps[e.current_step] ? `${e.current_step + 1} · ${STEP_LABEL[c.steps[e.current_step].type]}` : e.status === "completed" ? "Done" : "—",
    next: e.next_run_at,
    reason: e.stop_reason,
  }));

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-5">
        {[
          ["Enrolled", enr.counts.total],
          ["In progress", enr.counts.live],
          ["Finished", enr.counts.completed],
          ["Stopped", enr.counts.stopped],
          ["Failed", enr.counts.failed],
        ].map(([k, v]) => (
          <div key={k} className="bg-paper p-4">
            <div className="text-[12px] text-muted">{k}</div>
            <div className="mt-1 font-mono text-[24px] leading-none">{v}</div>
          </div>
        ))}
      </div>

      {c.status !== "archived" && <EnrollForm campaignId={c.id} lists={lists.map((l) => ({ id: l.id, name: l.name, count: l.count }))} draft={c.status === "draft"} />}

      <div>
        <div className="flex flex-wrap gap-1 text-[13px]">
          {FILTERS.map(([k, label]) => (
            <Link
              key={k}
              href={`/campaigns/${id}/leads${k ? `?status=${k}` : ""}`}
              className={cn("h-7 px-2.5 leading-7", (status ?? "") === k ? "bg-ink text-paper" : "bg-fill hover:bg-fill-2")}
            >
              {label}
            </Link>
          ))}
        </div>
        {rows.length ? (
          <>
            <EnrollmentTable campaignId={c.id} rows={rows} />
            {enr.pages > 1 && (
              <div className="mt-3 flex justify-end gap-4 text-[13px]">
                {enr.page > 1 && <Link className="link" href={`/campaigns/${id}/leads?${new URLSearchParams({ ...(status ? { status } : {}), page: String(enr.page - 1) })}`}>Previous</Link>}
                {enr.page < enr.pages && <Link className="link" href={`/campaigns/${id}/leads?${new URLSearchParams({ ...(status ? { status } : {}), page: String(enr.page + 1) })}`}>Next</Link>}
              </div>
            )}
          </>
        ) : (
          <EmptyState title="No one here yet" body="Add a list above. Suppressed people, people already in another live campaign and people the sequence can't reach are skipped." />
        )}
      </div>
    </div>
  );
}
