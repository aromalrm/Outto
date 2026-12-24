import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ACTION_LABEL } from "@/lib/limits";
import { STEP_LABEL, type StepType } from "@/lib/campaigns/steps";
import { compact, pct, PERIODS, rate, worstStep, type Period } from "@/lib/analytics/rates";
import type { loadAnalytics } from "@/lib/services/analytics";
import { CampaignPicker } from "./campaign-picker";

type Analytics = Awaited<ReturnType<typeof loadAnalytics>>;

/** A thin bar: ink on a light track. The figure beside it carries the number. */
function Meter({ value, label }: { value: number | null; label: string }) {
  const w = value === null ? 0 : Math.max(0, Math.min(1, value));
  return (
    <div className="mt-1.5 h-1 w-full bg-fill-2" title={label} aria-hidden>
      {w > 0 && <div className="h-1 bg-ink" style={{ width: `${Math.max(w * 100, 2)}%` }} />}
    </div>
  );
}

function RateCell({ part, whole, of }: { part: number; whole: number; of: string }) {
  const r = rate(part, whole);
  return (
    <td className="px-3 py-3 align-top">
      <div className="flex items-baseline justify-between gap-2">
        <span>{pct(r)}</span>
        <span className="text-[12px] text-muted tabular-nums">
          {part}/{whole}
        </span>
      </div>
      <Meter value={r} label={`${part} of ${whole} ${of}`} />
    </td>
  );
}

export function AnalyticsView({ days, totals, campaigns, senders, selected, steps }: { days: Period } & Analytics) {
  const tiles = [
    ["Sent", totals.sent, "invites, messages and emails"],
    ["Replies", totals.replies, "from campaign leads"],
    ["Interested", totals.interested, "people"],
    ["Meetings", totals.meetings, "booked"],
  ] as const;
  const worst = worstStep(steps);
  const top = steps[0]?.reached ?? 0;

  return (
    <div className="max-w-[1200px]">
      <PageHeader
        title="Analytics"
        description="How campaigns convert, where people drop off, and how hard each sender is working."
        actions={
          <div className="flex" role="group" aria-label="Period">
            {PERIODS.map((p) => (
              <Link
                key={p}
                href={`/analytics?days=${p}${selected ? `&campaign=${selected.id}` : ""}`}
                aria-current={p === days ? "page" : undefined}
                className={cn("flex h-8 items-center border border-line px-3 text-[13px] -ml-px first:ml-0", p === days ? "bg-ink text-paper border-ink" : "hover:bg-fill")}
              >
                {p} days
              </Link>
            ))}
          </div>
        }
      />

      <section aria-label={`Last ${days} days`} className="mt-6 grid grid-cols-2 gap-px bg-line md:grid-cols-4">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="bg-paper p-4">
            <div className="text-[13px] text-muted">{label}</div>
            <div className="mt-2 font-mono text-[28px] leading-none">{compact(value)}</div>
            <div className="mt-2 text-[12px] text-muted">
              {sub}, last {days} days
            </div>
          </div>
        ))}
      </section>

      {campaigns.length === 0 ? (
        <EmptyState title="Nothing to measure yet" body="Numbers show up here once a campaign has people in it.">
          <ButtonLink href="/campaigns">Go to campaigns</ButtonLink>
        </EmptyState>
      ) : (
        <>
          <section className="mt-10">
            <h2 className="text-[15px] font-medium">Campaigns</h2>
            <p className="mt-0.5 text-[13px] text-muted">All time. Rates are of people contacted, except accepted, which is of invites sent.</p>
            <div className="mt-3 overflow-x-auto border border-line">
              <table className="w-full min-w-[880px] text-[13px]">
                <thead className="bg-fill text-left text-[12px] text-muted">
                  <tr>
                    <th className="px-3 py-2 font-normal">Campaign</th>
                    <th className="px-3 py-2 text-right font-normal">Enrolled</th>
                    <th className="px-3 py-2 text-right font-normal">Contacted</th>
                    <th className="w-[14%] px-3 py-2 font-normal">Accepted</th>
                    <th className="w-[14%] px-3 py-2 font-normal">Replied</th>
                    <th className="w-[14%] px-3 py-2 font-normal">Interested</th>
                    <th className="w-[14%] px-3 py-2 font-normal">Meetings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {campaigns.map((c) => (
                    <tr key={c.id} className={cn(selected?.id === c.id && "bg-fill/50")}>
                      <td className="px-3 py-3 align-top">
                        <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">
                          {c.name}
                        </Link>
                        <div className="mt-1 flex items-center gap-2">
                          <Badge tone={c.status === "active" ? "solid" : "muted"}>{c.status}</Badge>
                          <span className="text-[12px] text-muted">
                            {c.messages + c.emails} message{c.messages + c.emails === 1 ? "" : "s"} sent
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right align-top">{c.enrolled}</td>
                      <td className="px-3 py-3 text-right align-top">{c.contacted}</td>
                      {c.invites > 0 ? <RateCell part={c.accepted} whole={c.invites} of="invites accepted" /> : <td className="px-3 py-3 align-top text-muted">No invites</td>}
                      <RateCell part={c.replied} whole={c.contacted} of="contacted replied" />
                      <RateCell part={c.interested} whole={c.contacted} of="contacted were interested" />
                      <RateCell part={c.meetings} whole={c.contacted} of="contacted booked a meeting" />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {selected && (
            <section id="steps" className="mt-10 scroll-mt-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-medium">Step drop-off</h2>
                  <p className="mt-0.5 text-[13px] text-muted">How far people got through the sequence, and why they stopped.</p>
                </div>
                <CampaignPicker campaigns={campaigns.map((c) => ({ id: c.id, name: c.name }))} value={selected.id} days={days} />
              </div>
              {steps.length === 0 ? (
                <p className="mt-3 bg-fill p-4 text-[13px] text-muted">This campaign has no steps yet.</p>
              ) : (
                <>
                  {worst && (
                    <p className="mt-3 border-l-2 border-ink pl-3 text-[13px]">
                      Most people who drop out do it at step {worst.step_index + 1} ({STEP_LABEL[worst.type as StepType] ?? worst.type}): {worst.dropped_here}{" "}
                      {worst.dropped_here === 1 ? "person" : "people"} stopped or failed there.
                    </p>
                  )}
                  <div className="mt-3 overflow-x-auto border border-line">
                    <table className="w-full min-w-[820px] text-[13px]">
                      <thead className="bg-fill text-left text-[12px] text-muted">
                        <tr>
                          <th className="px-3 py-2 font-normal">Step</th>
                          <th className="w-[30%] px-3 py-2 font-normal">Reached</th>
                          <th className="px-3 py-2 text-right font-normal">Done</th>
                          <th className="px-3 py-2 text-right font-normal">Here now</th>
                          <th className="px-3 py-2 text-right font-normal">Replied or booked here</th>
                          <th className="px-3 py-2 text-right font-normal">Stopped or failed here</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line tabular-nums">
                        {steps.map((s) => {
                          const r = rate(s.reached, top);
                          return (
                            <tr key={s.step_index}>
                              <td className="px-3 py-3">
                                <span className="text-muted">{s.step_index + 1}.</span> {STEP_LABEL[s.type as StepType] ?? s.type}
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span>{s.reached}</span>
                                  <span className="text-[12px] text-muted">{pct(r)}</span>
                                </div>
                                <Meter value={r} label={`${s.reached} of ${top} reached this step`} />
                              </td>
                              <td className="px-3 py-3 text-right">{s.done ?? <span className="text-muted">–</span>}</td>
                              <td className="px-3 py-3 text-right">{s.here}</td>
                              <td className="px-3 py-3 text-right">{s.replied_here}</td>
                              <td className={cn("px-3 py-3 text-right", worst?.step_index === s.step_index && "font-medium")}>{s.dropped_here}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          )}
        </>
      )}

      <section className="mt-10 pb-10">
        <h2 className="text-[15px] font-medium">Senders</h2>
        <p className="mt-0.5 text-[13px] text-muted">Today against each sender&apos;s daily cap (warm-up included), and totals for the last {days} days.</p>
        {senders.length === 0 ? (
          <p className="mt-3 bg-fill p-4 text-[13px] text-muted">No senders connected.</p>
        ) : (
          <div className="mt-3 grid gap-px border border-line bg-line md:grid-cols-2">
            {senders.map((s) => (
              <div key={s.id} className="bg-paper p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-[12px] text-muted">{s.owner ?? "No owner"}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <Badge tone="outline">{s.channel === "linkedin" ? "LinkedIn" : "Email"}</Badge>
                    {s.status !== "ok" && <Badge tone="muted">{s.status.replace("_", " ")}</Badge>}
                  </div>
                </div>
                <dl className="mt-4 space-y-3 text-[13px] tabular-nums">
                  {s.actions.map((a) => (
                    <div key={a.action}>
                      <div className="flex items-baseline justify-between gap-2">
                        <dt>{ACTION_LABEL[a.action]}</dt>
                        <dd>
                          {a.today}/{a.cap} today <span className="ml-2 text-[12px] text-muted">{compact(a.period)} in {days}d</span>
                        </dd>
                      </div>
                      <Meter value={a.cap > 0 ? a.today / a.cap : null} label={`${a.today} of ${a.cap} today`} />
                    </div>
                  ))}
                </dl>
                {s.channel === "linkedin" && (
                  <div className="mt-4 text-[12px] text-muted">
                    Invites accepted: {pct(rate(s.accepted, s.invites))} ({s.accepted}/{s.invites}, last {days} days)
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
