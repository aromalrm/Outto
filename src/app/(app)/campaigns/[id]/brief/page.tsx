import { notFound } from "next/navigation";
import { getCampaign } from "@/lib/services/campaigns";
import { BriefForm } from "./brief-form";
import { archiveCampaign } from "@/lib/services/campaign-actions";

export const metadata = { title: "Brief · Outto" };

export default async function BriefPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCampaign(id);
  if (!c) notFound();
  return (
    <div className="grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
      <BriefForm id={c.id} name={c.name} brief={c.brief} />
      <aside className="space-y-6 text-[13px] text-muted">
        <p>The brief is what AI steps write from, together with each lead&apos;s profile, recent posts and company. Templates can ignore it.</p>
        <p>Short and specific beats long. One offer, one ask.</p>
        <form action={archiveCampaign} className="border-t border-line pt-6">
          <input type="hidden" name="id" value={c.id} />
          <button className="link text-ink">Archive campaign</button>
          <p className="mt-1">Stops everyone still in it.</p>
        </form>
      </aside>
    </div>
  );
}
