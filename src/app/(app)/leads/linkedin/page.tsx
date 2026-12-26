import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/app/page-header";
import { ButtonLink } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { unipileConfigured } from "@/lib/env";
import { LinkedinImporter } from "@/components/leads/linkedin-importer";
import { FindLeads } from "@/components/leads/find-leads";
import { EngagersImporter } from "@/components/leads/engagers-importer";
import { NetworkImporter } from "@/components/leads/network-importer";
import { WaitingImports, type WaitingImport } from "@/components/leads/waiting-imports";
import type { SearchSource } from "@/lib/services/linkedin-import-actions";
import type { EngagersSource, NetworkSource } from "@/lib/leads/sources";
import { cn } from "@/lib/cn";

export const metadata = { title: "Find and import leads" };

const TABS = {
  find: { label: "Find Leads", description: "Search LinkedIn or Sales Navigator by title, location, industry and more, preview the results, then import them." },
  url: { label: "Search URL", description: "Paste a people search, Sales Navigator search or lead list. Outto pulls the results through one of your accounts, a page at a time." },
  engagers: { label: "Post engagers", description: "Import the people who reacted to or commented on a LinkedIn post, and optionally keep importing new ones every hour." },
  network: { label: "My network", description: "Import an account's 1st-degree connections." },
} as const;
type Tab = keyof typeof TABS;

type Source = (SearchSource & { filters?: unknown }) | EngagersSource | NetworkSource;

function waiting(l: { id: string; name: string; source: Source }): WaitingImport | null {
  const s = l.source;
  if (s.type === "find_leads") {
    if (s.status === "done") return null;
    return { id: l.id, name: l.name, type: "find_leads", status: s.status, imported: s.imported ?? 0, goal: s.max ?? null, detail: s.label ?? "", following: false, followUntil: null };
  }
  if (s.type === "post_engagers") {
    if (s.status === "done" && !s.follow) return null;
    return { id: l.id, name: l.name, type: "post_engagers", status: s.status, imported: s.imported, goal: s.total ?? null, detail: s.url, following: s.follow, followUntil: s.follow_until ?? null };
  }
  if (s.type === "network") {
    if (s.status === "done") return null;
    return { id: l.id, name: l.name, type: "network", status: s.status, imported: s.imported, goal: s.max, detail: "1st-degree connections", following: false, followUntil: null };
  }
  return null;
}

export default async function LinkedinImportPage({ searchParams }: { searchParams: Promise<{ url?: string; tab?: string }> }) {
  const sp = await searchParams;
  // the browser extension opens this page with the search the person was looking at
  const initialUrl = typeof sp.url === "string" ? sp.url.slice(0, 2000) : "";
  const tab: Tab = sp.tab && sp.tab in TABS ? (sp.tab as Tab) : initialUrl ? "url" : "find";
  const supabase = await createClient();
  const [{ data: senders }, { data: lists }] = await Promise.all([
    supabase.from("sender_accounts").select("id, display_name, handle, provider, status").eq("channel", "linkedin").order("created_at"),
    supabase.from("lead_lists").select("id, name, source").not("source", "is", null).order("created_at", { ascending: false }).limit(200),
  ]);

  const all = (lists ?? []).map((l) => ({ id: l.id as string, name: l.name as string, source: l.source as Source }));
  const queued = all
    .filter((l): l is { id: string; name: string; source: SearchSource } => (l.source.type === "linkedin_search" || l.source.type === "sales_nav") && !!(l.source as SearchSource).url)
    .filter((l) => l.source.status !== "done");
  const others = all.map(waiting).filter((w) => w !== null);
  const usable = (senders ?? []).filter((s) => s.status === "ok").map((s) => ({ id: s.id, name: s.display_name ?? s.handle ?? "LinkedIn account", provider: s.provider }));

  return (
    <div className="max-w-[900px]">
      <Link href="/leads" className="link text-[13px] text-muted">
        Leads
      </Link>
      <div className="mt-3">
        <PageHeader title="Find and import leads" description={TABS[tab].description} />
      </div>
      <nav className="mt-6 flex gap-6 border-b border-line text-[13px]" aria-label="Lead sources">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link
            key={t}
            href={`/leads/linkedin?tab=${t}`}
            aria-current={t === tab ? "page" : undefined}
            className={cn("-mb-px border-b-2 pb-2", t === tab ? "border-ink font-medium" : "border-transparent text-muted hover:text-ink")}
          >
            {TABS[t].label}
          </Link>
        ))}
      </nav>

      {!unipileConfigured ? (
        <EmptyState title="Unipile isn't configured" body="Add UNIPILE_DSN and UNIPILE_API_KEY to the environment, then connect a LinkedIn account." />
      ) : !usable.length ? (
        <EmptyState
          title="No LinkedIn account ready"
          body={senders?.length ? "Your LinkedIn accounts need attention before they can search." : "Connect a LinkedIn account first. Imports run through it, within its daily allowance."}
        >
          <ButtonLink href="/senders">Go to Senders</ButtonLink>
        </EmptyState>
      ) : (
        <>
          {tab === "find" && <FindLeads senders={usable} />}
          {tab === "url" && <LinkedinImporter senders={usable} queued={queued} initialUrl={initialUrl} />}
          {tab === "engagers" && <EngagersImporter senders={usable} />}
          {tab === "network" && <NetworkImporter senders={usable} />}
          <WaitingImports items={others} />
        </>
      )}
    </div>
  );
}
