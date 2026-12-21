import { PageHeader, EmptyState, Phase } from "@/components/app/page-header";

export const metadata = { title: "Approvals · Outto" };

export default function Page() {
  return (
    <div className="max-w-[1100px]">
      <PageHeader title="Approvals" actions={<Phase n={3} />} />
      <EmptyState title="Nothing here yet" body="Every AI-drafted message lands here for review. Approve, edit, regenerate or discard, one lead at a time or in bulk." />
    </div>
  );
}
