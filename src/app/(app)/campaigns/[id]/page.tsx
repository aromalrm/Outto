import { notFound } from "next/navigation";
import { getCampaign, listSendersForPicker } from "@/lib/services/campaigns";
import { SequenceBuilder } from "@/components/campaigns/sequence-builder";

export const metadata = { title: "Sequence · Outto" };
// AI step previews call Claude from a server action
export const maxDuration = 300;

export default async function SequencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [c, senders] = await Promise.all([getCampaign(id), listSendersForPicker()]);
  if (!c) notFound();
  const chosen = senders.filter((s) => c.sender_ids.includes(s.id));
  return (
    <SequenceBuilder
      campaignId={c.id}
      initial={c.steps}
      senders={{ linkedin: chosen.some((s) => s.channel === "linkedin"), email: chosen.some((s) => s.channel === "email") }}
      locked={c.status !== "draft"}
    />
  );
}
