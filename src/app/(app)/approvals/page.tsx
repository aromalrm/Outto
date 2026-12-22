import Link from "next/link";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { ApprovalQueue } from "@/components/approvals/queue";
import { cn } from "@/lib/cn";
import { loadQueue, queueCampaigns, queueCounts, type QueueFilter } from "@/lib/services/approvals";
import { approveAllForCampaign } from "@/lib/services/draft-actions";

export const metadata = { title: "Approvals · Outto" };
// rewriting a draft calls Claude from a server action
export const maxDuration = 300;

const TABS: { key: QueueFilter; label: string }[] = [
  { key: "review", label: "To review" },
  { key: "writing", label: "Being written" },
  { key: "failed", label: "Couldn't write" },
];

async function load(filter: QueueFilter, campaign?: string) {
  const [items, counts, campaigns] = await Promise.all([loadQueue(filter, campaign), queueCounts(campaign), queueCampaigns()]);
  return { items, counts, campaigns, now: Date.now() };
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ tab?: string; campaign?: string }> }) {
  const sp = await searchParams;
  const filter: QueueFilter = sp.tab === "writing" || sp.tab === "failed" ? sp.tab : "review";
  const campaign = sp.campaign && /^[0-9a-f-]{36}$/.test(sp.campaign) ? sp.campaign : undefined;
  const { items, counts, campaigns, now } = await load(filter, campaign);
  const href = (p: { tab?: string; campaign?: string }) => {
    const q = new URLSearchParams();
    const tab = p.tab ?? filter;
    if (tab !== "review") q.set("tab", tab);
    const c = "campaign" in p ? p.campaign : campaign;
    if (c) q.set("campaign", c);
    return `/approvals${q.size ? `?${q}` : ""}`;
  };

  return (
    <div className="max-w-[1200px]">
      <PageHeader
        title="Approvals"
        description="Nothing is sent without approval. Approved messages go out at the sender's next slot, never before the step is due."
      />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <nav className="flex gap-4 text-sm">
          {TABS.map((t) => (
            <Link key={t.key} href={href({ tab: t.key })} className={cn(filter === t.key ? "font-semibold text-ink" : "text-muted hover:text-ink")}>
              {t.label} <span className="font-mono text-[12px]">{counts[t.key]}</span>
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2 text-[13px]">
          <span className="text-muted">Campaign</span>
          <div className="flex flex-wrap gap-1">
            <Link href={href({ campaign: undefined })} className={cn("px-2 py-1", !campaign ? "bg-ink text-paper" : "bg-fill")}>
              All
            </Link>
            {campaigns.map((c) => (
              <Link key={c.id} href={href({ campaign: c.id })} className={cn("px-2 py-1", campaign === c.id ? "bg-ink text-paper" : "bg-fill")}>
                {c.name}
              </Link>
            ))}
          </div>
          {campaign && filter === "review" && items.length > 0 && (
            <form action={approveAllForCampaign}>
              <input type="hidden" name="campaign_id" value={campaign} />
              <Button size="sm" variant="secondary">
                Approve all without issues
              </Button>
            </form>
          )}
        </div>
      </div>
      <ApprovalQueue key={`${filter}:${campaign ?? ""}`} items={items} filter={filter} now={now} />
    </div>
  );
}
