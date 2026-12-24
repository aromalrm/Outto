import Link from "next/link";
import { notFound } from "next/navigation";
import { getCampaign, listSendersForPicker } from "@/lib/services/campaigns";
import { buildSeats, channelsNeeded } from "@/lib/campaigns/engine";
import { EmptyState } from "@/components/app/page-header";
import { ButtonLink } from "@/components/ui/button";
import { SendersForm } from "./senders-form";

export const metadata = { title: "Senders · Outto" };

export default async function SendersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [c, senders] = await Promise.all([getCampaign(id), listSendersForPicker()]);
  if (!c) notFound();
  if (!senders.length) {
    return (
      <EmptyState title="No accounts connected" body="Connect a LinkedIn account or mailbox first.">
        <ButtonLink href="/senders">Go to Senders</ButtonLink>
      </EmptyState>
    );
  }
  const needs = channelsNeeded(c.steps);
  const chosen = senders.filter((s) => c.sender_ids.includes(s.id));
  const seats = buildSeats(chosen, needs);
  return (
    <div className="grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
      <SendersForm id={c.id} senders={senders} selected={c.sender_ids} />
      <aside className="space-y-4 text-[13px] text-muted">
        <p>
          Leads are shared out evenly across teammates. Each lead hears from one person: that teammate&apos;s LinkedIn and
          their mailbox.
        </p>
        <div className="bg-fill p-4 text-ink">
          <div className="font-mono text-[11px] uppercase text-muted">This sequence needs</div>
          <div className="mt-1">{[needs.linkedin && "LinkedIn", needs.email && "a mailbox"].filter(Boolean).join(" and ") || "no channel yet"}</div>
          <div className="mt-3 font-mono text-[11px] uppercase text-muted">Teammates who can send</div>
          <div className="mt-1 font-mono text-[20px]">{seats.length}</div>
        </div>
        <Link href="/senders" className="link">
          Manage accounts
        </Link>
      </aside>
    </div>
  );
}
