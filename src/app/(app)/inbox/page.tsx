import { PageHeader, EmptyState, Phase } from "@/components/app/page-header";

export const metadata = { title: "Inbox · Outto" };

export default function Page() {
  return (
    <div className="max-w-[1100px]">
      <PageHeader title="Inbox" actions={<Phase n={4} />} />
      <EmptyState title="Nothing here yet" body="LinkedIn and email replies in one place, tagged by intent, with a drafted reply ready to approve." />
    </div>
  );
}
