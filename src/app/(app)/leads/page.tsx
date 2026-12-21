import { PageHeader, EmptyState, Phase } from "@/components/app/page-header";

export const metadata = { title: "Leads · Outto" };

export default function Page() {
  return (
    <div className="max-w-[1100px]">
      <PageHeader title="Leads" actions={<Phase n={1} />} />
      <EmptyState title="Nothing here yet" body="Import from Sales Navigator or CSV, enrich with Apollo or Clay, and skip anyone already in HubSpot." />
    </div>
  );
}
