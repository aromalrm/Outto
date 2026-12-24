import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/app/page-header";
import { Arrow, ButtonLink } from "@/components/ui/button";

export const metadata = { title: "Home · Outto" };

export default async function HomePage() {
  const user = await requireUser();
  if (!user.onboarded_at) redirect("/onboarding");
  const supabase = await createClient();
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const [senders, leads, campaigns, drafts, replies, sent, failed] = await Promise.all([
    supabase.from("sender_accounts").select("id", { count: "exact", head: true }).eq("status", "ok"),
    supabase.from("leads").select("id", { count: "exact", head: true }),
    supabase.from("campaigns").select("id", { count: "exact", head: true }).eq("status", "active"),
    supabase.from("drafts").select("id", { count: "exact", head: true }).eq("kind", "step").eq("status", "awaiting_review"),
    supabase.from("conversations").select("id", { count: "exact", head: true }).eq("needs_reply", true),
    supabase.from("tasks").select("id", { count: "exact", head: true }).eq("status", "done").gte("done_at", since.toISOString()),
    supabase.from("tasks").select("id", { count: "exact", head: true }).eq("status", "failed").gte("created_at", new Date(since.getTime() - 6 * 86_400_000).toISOString()),
  ]);
  const stats = [
    ["Live senders", senders.count ?? 0, "/senders"],
    ["Leads", leads.count ?? 0, "/leads"],
    ["Active campaigns", campaigns.count ?? 0, "/campaigns"],
    ["Awaiting approval", drafts.count ?? 0, "/approvals"],
    ["Needs reply", replies.count ?? 0, "/inbox"],
    ["Actions today", sent.count ?? 0, "/senders"],
  ] as const;
  const first = user.full_name?.split(" ")[0];

  return (
    <div className="max-w-[1100px]">
      <PageHeader title={first ? `Morning, ${first}` : "Home"} description="What needs you today." />
      <div className="mt-6 grid grid-cols-2 gap-px bg-line md:grid-cols-6">
        {stats.map(([label, n, href]) => (
          <a key={label} href={href} className="bg-paper p-4 hover:bg-fill">
            <div className="text-[13px] text-muted">{label}</div>
            <div className="mt-2 font-mono text-[28px] leading-none">{n}</div>
          </a>
        ))}
      </div>
      {(failed.count ?? 0) > 0 && (
        <p className="mt-4 border-l-2 border-ink pl-3 text-[13px]">
          {failed.count} send{failed.count === 1 ? "" : "s"} failed this week. Check the campaign&apos;s Leads tab, filtered to Failed.
        </p>
      )}
      {(campaigns.count ?? 0) === 0 && (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 bg-fill p-6">
          <div>
            <div className="display text-[22px]">Create your first campaign</div>
            <p className="mt-1 text-sm text-muted">Pick a list, write a brief, and Claude drafts every step for review.</p>
          </div>
          <ButtonLink href="/campaigns">
            Create your first campaign <Arrow />
          </ButtonLink>
        </div>
      )}
    </div>
  );
}
