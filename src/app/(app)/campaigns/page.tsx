import { PageHeader, EmptyState, Phase } from "@/components/app/page-header";

export const metadata = { title: "Campaigns · Outto" };

export default function Page() {
  return (
    <div className="max-w-[1100px]">
      <PageHeader title="Campaigns" actions={<Phase n={2} />} />
      <EmptyState title="Nothing here yet" body="Write a brief, build the sequence (invite, wait until connected, message, email), pick senders and enroll a list." />
    </div>
  );
}
