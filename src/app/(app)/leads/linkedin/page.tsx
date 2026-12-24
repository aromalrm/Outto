import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/app/page-header";
import { ButtonLink } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { unipileConfigured } from "@/lib/env";
import { LinkedinImporter } from "@/components/leads/linkedin-importer";
import type { SearchSource } from "@/lib/services/linkedin-import-actions";

export const metadata = { title: "Import from LinkedIn" };

export default async function LinkedinImportPage({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  // the browser extension opens this page with the search the person was looking at
  const initialUrl = typeof (await searchParams).url === "string" ? (await searchParams).url!.slice(0, 2000) : "";
  const supabase = await createClient();
  const [{ data: senders }, { data: lists }] = await Promise.all([
    supabase
      .from("sender_accounts")
      .select("id, display_name, handle, provider, status")
      .eq("channel", "linkedin")
      .order("created_at"),
    supabase.from("lead_lists").select("id, name, source").not("source", "is", null).order("created_at", { ascending: false }),
  ]);

  const queued = (lists ?? [])
    .map((l) => ({ id: l.id as string, name: l.name as string, source: l.source as SearchSource }))
    .filter((l) => l.source?.url && l.source.status !== "done");
  const usable = (senders ?? []).filter((s) => s.status === "ok");

  return (
    <div className="max-w-[900px]">
      <Link href="/leads" className="link text-[13px] text-muted">
        Leads
      </Link>
      <div className="mt-3">
        <PageHeader
          title="Import from LinkedIn"
          description="Paste a people search, Sales Navigator search or lead list. Outto pulls the results through one of your connected accounts, a page at a time."
        />
      </div>

      {!unipileConfigured ? (
        <EmptyState title="Unipile isn't configured" body="Add UNIPILE_DSN and UNIPILE_API_KEY to the environment, then connect a LinkedIn account." />
      ) : !usable.length ? (
        <EmptyState
          title="No LinkedIn account ready"
          body={
            senders?.length
              ? "Your LinkedIn accounts need attention before they can search."
              : "Connect a LinkedIn account first. Searches run through it, within its daily allowance."
          }
        >
          <ButtonLink href="/senders">Go to Senders</ButtonLink>
        </EmptyState>
      ) : (
        <LinkedinImporter
          senders={usable.map((s) => ({ id: s.id, name: s.display_name ?? s.handle ?? "LinkedIn account", provider: s.provider }))}
          queued={queued}
          initialUrl={initialUrl}
        />
      )}
    </div>
  );
}
