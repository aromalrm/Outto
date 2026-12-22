import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { listCampaigns } from "@/lib/services/campaigns";
import { createCampaign } from "@/lib/services/campaign-actions";

export const metadata = { title: "Campaigns · Outto" };

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const [{ error }, campaigns] = await Promise.all([searchParams, listCampaigns()]);
  return (
    <div className="max-w-[1100px]">
      <PageHeader title="Campaigns" description="A brief, a sequence, a few senders and a list of people." />

      <form action={createCampaign} className="mt-6 flex flex-wrap items-center gap-2 bg-fill p-4">
        <Input name="name" placeholder="New campaign name" aria-label="Campaign name" required maxLength={100} className="max-w-[320px] bg-paper" />
        <label className="flex items-center gap-2 px-2 text-[13px]">
          <input type="checkbox" name="starter" value="linkedin" defaultChecked className="accent-ink" />
          Start from the LinkedIn sequence (view, invite, wait, message, follow-up)
        </label>
        <Button className="ml-auto">Create campaign</Button>
      </form>
      {error && (
        <p role="alert" className="mt-3 border-l-2 border-ink pl-3 text-[13px]">
          {error}
        </p>
      )}

      {campaigns.length === 0 ? (
        <EmptyState title="No campaigns yet" body="Create one above. You'll write the brief first, then build the sequence and add people." />
      ) : (
        <table className="mt-6 w-full text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-muted">
              <th className="py-2 font-normal">Campaign</th>
              <th className="py-2 font-normal">Status</th>
              <th className="py-2 text-right font-normal">Senders</th>
              <th className="py-2 text-right font-normal">Enrolled</th>
              <th className="py-2 text-right font-normal">In progress</th>
              <th className="py-2 text-right font-normal">Finished</th>
              <th className="py-2 text-right font-normal">Stopped</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {campaigns.map((c) => (
              <tr key={c.id} className="hover:bg-fill/60">
                <td className="py-2.5">
                  <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">
                    {c.name}
                  </Link>
                  {c.owner && <div className="text-muted">{c.owner}</div>}
                </td>
                <td className="py-2.5">
                  <Badge tone={c.status === "active" ? "solid" : c.status === "paused" ? "outline" : "muted"}>{c.status}</Badge>
                </td>
                {[c.senders, c.stats.total, c.stats.live, c.stats.completed, c.stats.stopped].map((n, i) => (
                  <td key={i} className="py-2.5 text-right font-mono">
                    {n}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
