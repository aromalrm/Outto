import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { getCampaign } from "@/lib/services/campaigns";
import { CampaignTabs, TabLinks } from "@/components/campaigns/tabs";
import { CampaignControls } from "@/components/campaigns/controls";

export default async function CampaignLayout({ params, children }: { params: Promise<{ id: string }>; children: React.ReactNode }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const c = await getCampaign(id);
  if (!c) notFound();
  const base = `/campaigns/${id}`;
  return (
    <div className="max-w-[1100px]">
      <Link href="/campaigns" className="link text-[13px] text-muted">
        Campaigns
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <h1 className="display flex items-center gap-3 text-[30px]">
          {c.name}
          <Badge tone={c.status === "active" ? "solid" : c.status === "paused" ? "outline" : "muted"}>{c.status}</Badge>
        </h1>
        <CampaignControls id={c.id} status={c.status} />
      </div>
      <Suspense fallback={<TabLinks base={base} path="" />}>
        <CampaignTabs base={base} />
      </Suspense>
      <div className="mt-6">{children}</div>
    </div>
  );
}
