import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/app/page-header";
import { ThreadPane } from "@/components/inbox/thread";
import { SentimentBadge, relativeTime } from "@/components/inbox/bits";
import { cn } from "@/lib/cn";
import { inboxCounts, inboxFilters, loadInbox, loadThread, type InboxFilter } from "@/lib/services/inbox";

export const metadata = { title: "Inbox · Outto" };
// drafting or rewriting a reply calls Claude from a server action
export const maxDuration = 300;

const TABS: { key: InboxFilter; label: string }[] = [
  { key: "needs_reply", label: "Needs reply" },
  { key: "interested", label: "Interested" },
  { key: "all", label: "All" },
];

const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/.test(v) ? v : undefined);

async function load(f: { filter: InboxFilter; sender?: string; campaign?: string; selected?: string }) {
  const [rows, counts, filters] = await Promise.all([loadInbox(f), inboxCounts(f), inboxFilters()]);
  const selected = f.selected ?? rows[0]?.id;
  const thread = selected ? await loadThread(selected) : null;
  return { rows, counts, filters, thread, now: Date.now() };
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ f?: string; sender?: string; campaign?: string; c?: string }> }) {
  const sp = await searchParams;
  const filter: InboxFilter = sp.f === "interested" || sp.f === "all" ? sp.f : "needs_reply";
  const sender = uuid(sp.sender);
  const campaign = uuid(sp.campaign);
  const { rows, counts, filters, thread, now } = await load({ filter, sender, campaign, selected: uuid(sp.c) });

  const href = (p: { f?: InboxFilter; sender?: string | null; campaign?: string | null; c?: string | null }) => {
    const q = new URLSearchParams();
    const f = p.f ?? filter;
    if (f !== "needs_reply") q.set("f", f);
    const s = p.sender === undefined ? sender : p.sender;
    if (s) q.set("sender", s);
    const cm = p.campaign === undefined ? campaign : p.campaign;
    if (cm) q.set("campaign", cm);
    if (p.c) q.set("c", p.c);
    return `/inbox${q.size ? `?${q}` : ""}`;
  };

  return (
    <div className="max-w-[1300px]">
      <PageHeader title="Inbox" description="LinkedIn and email replies to your campaigns, labeled by Claude, with a reply drafted for you to approve." />

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]">
        <nav className="flex gap-4 text-sm">
          {TABS.map((t) => (
            <Link key={t.key} href={href({ f: t.key })} className={cn(filter === t.key ? "font-semibold text-ink" : "text-muted hover:text-ink")}>
              {t.label} <span className="font-mono text-[12px]">{counts[t.key]}</span>
            </Link>
          ))}
        </nav>
        {filters.senders.length > 1 && (
          <Chips label="Sender" all={href({ sender: null })} active={sender} items={filters.senders.map((s) => ({ id: s.id, name: s.name, href: href({ sender: s.id }) }))} />
        )}
        {filters.campaigns.length > 0 && (
          <Chips label="Campaign" all={href({ campaign: null })} active={campaign} items={filters.campaigns.map((c) => ({ id: c.id, name: c.name, href: href({ campaign: c.id }) }))} />
        )}
      </div>

      {rows.length === 0 && !thread ? (
        <div className="mt-6">
          <EmptyState
            title={filter === "needs_reply" ? "Nothing waiting" : "No conversations yet"}
            body="Replies to your campaigns land here as they arrive, labeled and with a reply drafted. Connect the inbox webhooks in Settings for instant delivery; otherwise it syncs every 15 minutes."
          />
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-px bg-line md:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <ul className="max-h-[calc(100vh-200px)] overflow-y-auto bg-paper">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={href({ c: r.id })}
                  className={cn("block border-b border-line px-4 py-3 text-[13px] hover:bg-fill", thread?.id === r.id && "bg-fill")}
                  aria-current={thread?.id === r.id ? "true" : undefined}
                >
                  <div className="flex items-center gap-2">
                    {r.needsReply && <span className="size-1.5 shrink-0 bg-ink" aria-label="Needs reply" />}
                    <span className={cn("truncate", r.needsReply ? "font-semibold" : "font-medium")}>{r.lead?.name ?? "Unknown"}</span>
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-muted">{relativeTime(r.lastMessageAt, now)}</span>
                  </div>
                  <div className="truncate text-muted">{[r.lead?.title, r.lead?.company].filter(Boolean).join(" · ") || "\u00a0"}</div>
                  <div className="mt-1 line-clamp-2 text-ink/80">{r.preview}</div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] uppercase text-muted">{r.channel === "email" ? "Email" : "LinkedIn"}</span>
                    {r.sentiment && <SentimentBadge sentiment={r.sentiment} />}
                    {r.booked && <span className="font-mono text-[11px] uppercase">· Booked</span>}
                  </div>
                </Link>
              </li>
            ))}
            {rows.length === 0 && <li className="px-4 py-6 text-[13px] text-muted">No conversations match these filters.</li>}
          </ul>
          <section className="min-w-0 bg-paper">
            {thread ? <ThreadPane key={thread.id} thread={thread} now={now} /> : <div className="p-8 text-[13px] text-muted">Pick a conversation.</div>}
          </section>
        </div>
      )}
    </div>
  );
}

function Chips({ label, all, active, items }: { label: string; all: string; active?: string; items: { id: string; name: string; href: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 text-muted">{label}</span>
      <Link href={all} className={cn("px-2 py-1", !active ? "bg-ink text-paper" : "bg-fill")}>
        All
      </Link>
      {items.map((i) => (
        <Link key={i.id} href={i.href} className={cn("px-2 py-1", active === i.id ? "bg-ink text-paper" : "bg-fill")}>
          {i.name}
        </Link>
      ))}
    </div>
  );
}
