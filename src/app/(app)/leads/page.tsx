import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/app/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listLeads, listLists, totalLeads } from "@/lib/services/leads";
import { createList, deleteList } from "@/lib/services/lead-actions";
import { LeadsTable } from "@/components/leads/leads-table";
import { ListReview } from "@/components/leads/list-review";
import { cn } from "@/lib/cn";
import { apolloConfigured, env, hubspotConfigured } from "@/lib/env";
import { listClaySubroutines } from "@/lib/services/clay";

export const metadata = { title: "Leads" };

type SP = { q?: string; list?: string; page?: string; error?: string; imported?: string };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const listId = sp.list && /^[0-9a-f-]{36}$/.test(sp.list) ? sp.list : undefined;
  const [leads, lists, total, clay] = await Promise.all([
    listLeads({ q: sp.q, list: listId, page: Number(sp.page) || 1 }),
    listLists(),
    totalLeads(),
    env.supabaseServiceKey ? listClaySubroutines() : Promise.resolve([]),
  ]);
  const current = lists.find((l) => l.id === listId);
  const href = (p: Partial<SP>) => {
    const u = new URLSearchParams();
    const merged = { q: sp.q, list: listId, ...p };
    Object.entries(merged).forEach(([k, v]) => v && u.set(k, String(v)));
    const s = u.toString();
    return s ? `/leads?${s}` : "/leads";
  };

  return (
    <div className="max-w-[1280px]">
      <PageHeader
        title="Leads"
        description={`${total.toLocaleString()} people across ${lists.length} list${lists.length === 1 ? "" : "s"}.`}
        actions={
          <>
            <ButtonLink href={`/leads/import${listId ? `?list=${listId}` : ""}`}>Import CSV</ButtonLink>
            <ButtonLink href="/leads/linkedin" variant="secondary">
              Find leads
            </ButtonLink>
            <ButtonLink href="/leads/suppressions" variant="ghost">
              Suppressions
            </ButtonLink>
          </>
        }
      />

      {sp.error && (
        <p role="alert" className="mt-4 border-l-2 border-ink pl-3 text-[13px]">
          {sp.error}
        </p>
      )}

      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="text-sm">
          <div className="mb-2 font-mono text-[11px] uppercase text-muted">Lists</div>
          <nav className="flex flex-col gap-0.5">
            <ListLink href={href({ list: undefined, page: undefined })} active={!listId} label="All leads" count={total} />
            {lists.map((l) => (
              <ListLink
                key={l.id}
                href={href({ list: l.id, page: undefined })}
                active={l.id === listId}
                label={l.name}
                count={l.count}
                pending={l.source?.status === "pending_import"}
              />
            ))}
          </nav>
          <form action={createList} className="mt-4 flex gap-1">
            <Input name="name" placeholder="New list" aria-label="New list name" className="h-8 text-[13px]" required />
            <button className="h-8 bg-ink px-3 text-[13px] text-paper">Add</button>
          </form>
        </aside>

        <section className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <form className="flex w-full max-w-[360px] gap-1" action="/leads">
              {listId && <input type="hidden" name="list" value={listId} />}
              <Input name="q" defaultValue={sp.q} placeholder="Search name, email, title, location" aria-label="Search leads" />
            </form>
            {current && (
              <div className="flex items-center gap-4 text-[13px]">
                <span className="font-medium">{current.name}</span>
                {current.source?.url && (
                  <a href={current.source.url} target="_blank" rel="noreferrer" className="link text-muted">
                    {current.source?.type === "post_engagers" ? "Source post" : "Source search"}
                  </a>
                )}
                <form action={deleteList}>
                  <input type="hidden" name="id" value={current.id} />
                  <button className="link text-muted">Delete list</button>
                </form>
              </div>
            )}
          </div>

          {listId && <ListReview listId={listId} />}

          {leads.rows.length === 0 ? (
            <EmptyState
              title={sp.q ? "No matches" : current ? "This list is empty" : "No leads yet"}
              body={
                sp.q
                  ? "Try a different name, email or title."
                  : "Import a CSV, or paste a Sales Navigator search to pull people in through your LinkedIn account."
              }
            >
              {!sp.q && <ButtonLink href={`/leads/import${listId ? `?list=${listId}` : ""}`}>Import CSV</ButtonLink>}
            </EmptyState>
          ) : (
            <>
              <LeadsTable
                rows={leads.rows}
                lists={lists.map(({ id, name }) => ({ id, name }))}
                currentList={listId}
                apollo={apolloConfigured}
                hubspot={hubspotConfigured}
                clay={clay.map(({ id, name }) => ({ id, name }))}
              />
              <div className="mt-4 flex items-center justify-between font-mono text-[12px] text-muted">
                <span>
                  {(leads.page - 1) * 50 + 1}–{Math.min(leads.page * 50, leads.total)} of {leads.total}
                </span>
                <span className="flex gap-4 font-sans text-[13px] text-ink">
                  {leads.page > 1 && (
                    <Link className="link" href={href({ page: String(leads.page - 1) })}>
                      Previous
                    </Link>
                  )}
                  {leads.page < leads.pages && (
                    <Link className="link" href={href({ page: String(leads.page + 1) })}>
                      Next
                    </Link>
                  )}
                </span>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function ListLink({ href, active, label, count, pending }: { href: string; active: boolean; label: string; count: number; pending?: boolean }) {
  return (
    <Link
      href={href}
      className={cn("flex h-8 items-center justify-between gap-2 px-2", active ? "bg-fill font-medium" : "text-muted hover:bg-fill hover:text-ink")}
    >
      <span className="truncate">{label}</span>
      <span className="font-mono text-[11px]">{pending ? "queued" : count}</span>
    </Link>
  );
}
