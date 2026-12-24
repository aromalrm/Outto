import Link from "next/link";
import { PageHeader } from "@/components/app/page-header";
import { listLists } from "@/lib/services/leads";
import { CsvImporter } from "@/components/leads/csv-importer";

export const metadata = { title: "Import CSV · Outto" };

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ list?: string }> }) {
  const [{ list }, lists] = await Promise.all([searchParams, listLists()]);
  return (
    <div className="max-w-[1100px]">
      <Link href="/leads" className="link text-[13px] text-muted">
        Leads
      </Link>
      <div className="mt-3">
        <PageHeader
          title="Import CSV"
          description="Exports from Sales Navigator, Apollo, Clay or a spreadsheet. Each row needs an email or a LinkedIn profile URL."
        />
      </div>
      <CsvImporter lists={lists.map(({ id, name }) => ({ id, name }))} defaultList={list} />
    </div>
  );
}
