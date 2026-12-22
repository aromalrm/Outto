import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { STEP_LABEL, type StepType } from "@/lib/campaigns/steps";
import { approveAllForCampaign, approveDraft, discardDraft } from "@/lib/services/draft-actions";

export const metadata = { title: "Approvals · Outto" };

type Row = {
  id: string;
  subject: string | null;
  body: string;
  status: string;
  created_at: string;
  step: { type: StepType } | null;
  enrollment: {
    campaign: { id: string; name: string } | null;
    lead: { id: string; full_name: string | null; title: string | null; company: { name: string | null } | null } | null;
  } | null;
};

export default async function ApprovalsPage() {
  const supabase = await createClient();
  const { data, count } = await supabase
    .from("drafts")
    .select(
      "id, subject, body, status, created_at, step:campaign_steps(type), enrollment:enrollments(campaign:campaigns(id, name), lead:leads(id, full_name, title, company:companies(name)))",
      { count: "exact" },
    )
    .eq("kind", "step")
    .in("status", ["awaiting_review", "pending_generation"])
    .order("created_at")
    .limit(50);
  const rows = (data ?? []) as unknown as Row[];
  const campaigns = [...new Map(rows.filter((r) => r.enrollment?.campaign).map((r) => [r.enrollment!.campaign!.id, r.enrollment!.campaign!])).values()];

  return (
    <div className="max-w-[1100px]">
      <PageHeader
        title="Approvals"
        description={`${count ?? 0} message${count === 1 ? "" : "s"} waiting. Nothing is sent without approval; approved messages go out at the sender's next slot.`}
      />
      {campaigns.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {campaigns.map((c) => (
            <form key={c.id} action={approveAllForCampaign}>
              <input type="hidden" name="campaign_id" value={c.id} />
              <Button size="sm" variant="secondary">
                Approve all for {c.name}
              </Button>
            </form>
          ))}
        </div>
      )}
      {!rows.length ? (
        <EmptyState title="All caught up" body="Drafts appear here when a lead reaches a message, invite note or email step." />
      ) : (
        <ul className="mt-6 space-y-4">
          {rows.map((d) => {
            const lead = d.enrollment?.lead;
            const type = d.step?.type;
            return (
              <li key={d.id} className="grid grid-cols-1 gap-4 bg-fill p-4 md:grid-cols-[240px_minmax(0,1fr)]">
                <div className="text-[13px]">
                  {lead ? (
                    <Link href={`/leads/${lead.id}`} className="font-medium hover:underline">
                      {lead.full_name ?? "Unnamed"}
                    </Link>
                  ) : (
                    "Lead"
                  )}
                  <div className="text-muted">{[lead?.title, lead?.company?.name].filter(Boolean).join(" · ")}</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {type && <Badge tone="muted">{STEP_LABEL[type]}</Badge>}
                    {d.enrollment?.campaign && <Badge tone="outline">{d.enrollment.campaign.name}</Badge>}
                  </div>
                </div>
                {d.status === "pending_generation" ? (
                  <p className="text-sm text-muted">AI draft. Generation arrives in phase 3.</p>
                ) : (
                  <form action={approveDraft} className="space-y-2">
                    <input type="hidden" name="id" value={d.id} />
                    {type === "email" && (
                      <input name="subject" defaultValue={d.subject ?? ""} aria-label="Subject" className="h-9 w-full bg-paper px-3 text-sm font-medium outline-none" />
                    )}
                    <textarea name="body" defaultValue={d.body} rows={Math.min(12, d.body.split("\n").length + 2)} aria-label="Message" className="w-full resize-y bg-paper p-3 text-sm outline-none" />
                    <div className="flex items-center gap-3">
                      <Button size="sm">Approve</Button>
                      <button formAction={discardDraft} className="link text-[13px] text-muted">
                        Discard and stop this lead
                      </button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
