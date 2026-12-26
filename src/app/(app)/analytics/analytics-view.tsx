import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ACTION_LABEL } from "@/lib/limits";
import { STEP_LABEL, type StepType } from "@/lib/campaigns/steps";
import { compact, pct, PERIODS, rate, worstStep, type Period } from "@/lib/analytics/rates";
import type { loadAnalytics } from "@/lib/services/analytics";
import { funnelSteps, MIN_CONTACTED, MIN_INVITES, rankBy, type Health } from "@/lib/analytics/insights";
import { CampaignPicker } from "./campaign-picker";
import { ClaudePlan } from "./claude-plan";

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

function HealthBadge({ h }: { h: Health }) {
  return <Badge tone={h.level === "risk" ? "solid" : h.level === "watch" ? "outline" : "muted"}>{h.label}</Badge>;
}

export function AnalyticsView({ days, totals, funnel, campaigns, senders, selected, steps, fixes, claude }: { days: Period; claude: boolean } & Analytics) {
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

      <section className="mt-10" aria-labelledby="fix-h">
        <h2 id="fix-h" className="text-[15px] font-medium">
          What to fix
        </h2>
        <p className="mt-0.5 text-[13px] text-muted">From the last {days} days: accounts first, then campaigns whose numbers are clearly off. Small numbers aren&apos;t judged.</p>
        {fixes.length === 0 ? (
          <p className="mt-3 bg-fill p-4 text-[13px] text-muted">Nothing stands out. Numbers under 30 invites or 30 people contacted aren&apos;t judged yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line border border-line">
            {fixes.map((f) => (
              <li key={f.title} className="flex items-start justify-between gap-4 p-4 text-[13px]">
                <div>
                  <div className={cn("font-medium", f.severity === 1 && "underline decoration-ink decoration-2 underline-offset-4")}>{f.title}</div>
                  <div className="mt-1 text-muted">{f.detail}</div>
                </div>
                {f.href && (
                  <Link href={f.href} className="shrink-0 text-[12px] hover:underline">
                    Open
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
        <ClaudePlan key={`${days}-${selected?.id ?? ""}`} days={days} campaignId={selected?.id} available={claude} />
      </section>

      <section className="mt-10" aria-labelledby="funnel-h">
        <h2 id="funnel-h" className="text-[15px] font-medium">
          Funnel
        </h2>
        <p className="mt-0.5 text-[13px] text-muted">People first contacted in the last {days} days, and how far they have got since. Each rate is of the step before it.</p>
        <div className="mt-3 grid grid-cols-2 gap-px border border-line bg-line md:grid-cols-5">
          {funnelSteps(funnel).map((st) => (
            <div key={st.key} className="bg-paper p-4">
              <div className="text-[13px] text-muted">{st.label}</div>
              <div className="mt-2 font-mono text-[24px] leading-none">{compact(st.n)}</div>
              <div className="mt-2 text-[12px] text-muted">{st.rate === null ? (st.key === "contacted" ? "people" : "–") : `${pct(st.rate)} ${st.of}`}</div>
              {st.rate !== null && <Meter value={st.rate} label={`${pct(st.rate)} ${st.of}`} />}
            </div>
          ))}
        </div>
      </section>

      {campaigns.length === 0 ? (
        <EmptyState title="Nothing to measure yet" body="Numbers show up here once a campaign has people in it.">
          <ButtonLink href="/campaigns">Go to campaigns</ButtonLink>
        </EmptyState>
      ) : (
        <>
          <section className="mt-10" aria-labelledby="board-h">
            <h2 id="board-h" className="text-[15px] font-medium">
              Leaderboard
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">
              Campaigns and accounts by reply rate, for people first contacted in the last {days} days. Under {MIN_CONTACTED} people contacted they rank last.
            </p>
            <div className="mt-3 grid gap-4 lg:grid-cols-2">
              {(
                [
                  ["Campaign", rankBy(campaigns.filter((c) => c.funnel.contacted > 0), (c) => c.funnel.replied, (c) => c.funnel.contacted, MIN_CONTACTED).map((c) => ({ id: c.id, name: c.name, href: `/campaigns/${c.id}`, f: c.funnel, health: null as Health | null }))],
                  ["Account", rankBy(senders.filter((s) => s.funnel.contacted > 0), (s) => s.funnel.replied, (s) => s.funnel.contacted, MIN_CONTACTED).map((s) => ({ id: s.id, name: s.name, href: "/senders", f: s.funnel, health: s.health }))],
                ] as const
              ).map(([title, rows]) => (
                <div key={title} className="overflow-x-auto border border-line">
                  <table className="w-full min-w-[480px] text-[13px]">
                    <thead className="bg-fill text-left text-[12px] text-muted">
                      <tr>
                        <th className="px-3 py-2 font-normal">{title}</th>
                        <th className="px-3 py-2 text-right font-normal">Contacted</th>
                        <th className="px-3 py-2 text-right font-normal">Accepted</th>
                        <th className="px-3 py-2 text-right font-normal">Replied</th>
                        <th className="px-3 py-2 text-right font-normal">Interested</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {rows.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-3 py-3 text-muted">
                            No one contacted in this period.
                          </td>
                        </tr>
                      ) : (
                        rows.map((r, i) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2.5">
                              <span className="mr-2 text-muted">{i + 1}</span>
                              <Link href={r.href} className="hover:underline">
                                {r.name}
                              </Link>
                              {r.health && r.health.level !== "healthy" && (
                                <span className="ml-2">
                                  <HealthBadge h={r.health} />
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right">{r.f.contacted}</td>
                            <td className={cn("px-3 py-2.5 text-right", r.f.invited < MIN_INVITES && "text-muted")}>{r.f.invited ? pct(rate(r.f.accepted, r.f.invited)) : "–"}</td>
                            <td className={cn("px-3 py-2.5 text-right", r.f.contacted < MIN_CONTACTED && "text-muted")}>{pct(rate(r.f.replied, r.f.contacted))}</td>
                            <td className="px-3 py-2.5 text-right">{r.f.interested}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </section>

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
                    <HealthBadge h={s.health} />
                  </div>
                </div>
                {s.health.notes.length > 0 && (
                  <ul className="mt-3 space-y-1 text-[12px] text-muted">
                    {s.health.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                )}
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
                {(s.failed > 0 || s.waitingReview > 0) && (
                  <div className="mt-1 text-[12px] text-muted">
                    {s.failed > 0 && `${s.failed} failed send${s.failed === 1 ? "" : "s"} in ${days}d`}
                    {s.failed > 0 && s.waitingReview > 0 && " · "}
                    {s.waitingReview > 0 && `${s.waitingReview} draft${s.waitingReview === 1 ? "" : "s"} waiting for review`}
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
