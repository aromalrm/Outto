import { PageHeader, EmptyState } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LimitMeter } from "@/components/app/limit-meter";
import { listSenders } from "@/lib/services/senders";
import { connectSender, setSenderPaused } from "@/lib/services/actions";
import { ACTION_LABEL, effectiveDaily, mergeLimits, warmupDaysLeft, type Action } from "@/lib/limits";
import { unipileConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Senders · Outto" };

const PROVIDER: Record<string, string> = {
  linkedin_classic: "LinkedIn",
  linkedin_sales_nav: "Sales Navigator",
  linkedin_recruiter: "Recruiter",
  gmail: "Gmail",
  outlook: "Outlook",
  imap: "Mailbox",
};

async function todayCounts() {
  const supabase = await createClient();
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const { data } = await supabase
    .from("tasks")
    .select("sender_id, action")
    .eq("status", "done")
    .gte("done_at", start.toISOString());
  const counts = new Map<string, number>();
  for (const t of data ?? []) counts.set(`${t.sender_id}:${t.action}`, (counts.get(`${t.sender_id}:${t.action}`) ?? 0) + 1);
  return counts;
}

export default async function SendersPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const [senders, counts] = await Promise.all([listSenders(), todayCounts()]);

  return (
    <div className="max-w-[1100px]">
      <PageHeader
        title="Senders"
        description="LinkedIn accounts and mailboxes that send for the team. Limits reset daily in each sender's timezone."
        actions={
          <>
            <ConnectButton channel="linkedin" label="Connect LinkedIn" />
            <ConnectButton channel="email" label="Connect mailbox" variant="secondary" />
          </>
        }
      />

      {!unipileConfigured && (
        <p className="mt-6 bg-fill p-3 font-mono text-[12px]">Setup needed: set UNIPILE_DSN and UNIPILE_API_KEY to connect accounts.</p>
      )}
      {sp.connect_error && (
        <p role="alert" className="mt-6 border-l-2 border-ink pl-3 text-[13px]">
          Connection failed. {sp.connect_error !== "1" ? sp.connect_error : "Try again."}
        </p>
      )}
      {sp.connected && (
        <p className="mt-6 border-l-2 border-ink pl-3 text-[13px]">
          Account connected. It appears below once Unipile confirms it, usually within a few seconds.
        </p>
      )}

      {senders.length === 0 ? (
        <EmptyState
          title="No senders yet"
          body="Connect a LinkedIn account and a work mailbox. New accounts warm up gradually before reaching full limits."
        >
          <ConnectButton channel="linkedin" label="Connect LinkedIn" />
        </EmptyState>
      ) : (
        <div className="mt-6 divide-y divide-line">
          {senders.map((s) => {
            const limits = mergeLimits(s.channel, s.limits);
            const actions = Object.keys(limits) as Action[];
            const left = Math.max(...actions.map((a) => warmupDaysLeft(a, limits[a]!, s.warmup_started_at)));
            const owner = s.owner as { full_name: string | null; email: string } | null;
            return (
              <div key={s.id} className="grid grid-cols-1 gap-6 py-5 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)_auto]">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{s.display_name ?? s.handle}</span>
                    <StatusBadge status={s.status} />
                  </div>
                  <div className="mt-1 font-mono text-[12px] text-muted">
                    {PROVIDER[s.provider ?? ""] ?? s.channel} · {s.handle ?? "—"}
                  </div>
                  <div className="mt-1 text-[12px] text-muted">
                    Owner {owner?.full_name ?? owner?.email} · {s.timezone}
                    {left > 0 && <> · warm-up, {left} days to full limits</>}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {actions.map((a) => (
                    <LimitMeter
                      key={a}
                      label={`${ACTION_LABEL[a]} today`}
                      used={counts.get(`${s.id}:${a}`) ?? 0}
                      max={effectiveDaily(a, limits[a]!, s.warmup_started_at)}
                    />
                  ))}
                </div>
                <div className="flex items-start gap-2">
                  {s.status === "needs_reauth" && <ConnectButton channel={s.channel} label="Reconnect" size="sm" />}
                  {(s.status === "ok" || s.status === "paused") && (
                    <form action={setSenderPaused}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="paused" value={s.status === "paused" ? "0" : "1"} />
                      <Button variant="secondary" size="sm">
                        {s.status === "paused" ? "Resume" : "Pause"}
                      </Button>
                    </form>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ConnectButton({
  channel,
  label,
  variant = "primary",
  size = "md",
}: {
  channel: "linkedin" | "email";
  label: string;
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
}) {
  return (
    <form action={connectSender}>
      <input type="hidden" name="channel" value={channel} />
      <input type="hidden" name="returnTo" value="/senders" />
      <Button variant={variant} size={size}>
        {label}
      </Button>
    </form>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === "ok") return <Badge tone="solid">Live</Badge>;
  if (status === "needs_reauth") return <Badge tone="outline">Reconnect</Badge>;
  if (status === "paused") return <Badge tone="muted">Paused</Badge>;
  return <Badge tone="muted">Connecting</Badge>;
}
