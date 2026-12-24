import Link from "next/link";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";
import { PixelScene } from "@/components/pixel/scene";
import { HeroPrompt } from "@/components/landing/hero-prompt";
import { HowItWorks } from "@/components/landing/how-it-works";

const CARD_SUNS = {
  a: { x: 0.8, y: 0.3, r: 0.06 },
  b: { x: 0.25, y: 0.35, r: 0.07 },
  c: { x: 0.7, y: 0.45, r: 0.05 },
};

export default function Landing() {
  return (
    <main>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <header className="relative z-10 mx-auto flex max-w-[1200px] items-center justify-between px-6 py-6">
          <Link href="/" aria-label="Outto home">
            <Logo />
          </Link>
          <nav className="flex items-center gap-6 text-sm">
            <a href="#how" className="link hidden sm:inline">
              How it works
            </a>
            <a href="#safety" className="link hidden sm:inline">
              Safety
            </a>
            <Link href="/sign-in" className="link">
              Sign in
            </Link>
            <ButtonLink href="/home" size="md">
              Dashboard <Arrow />
            </ButtonLink>
          </nav>
        </header>

        <div className="relative z-10 mx-auto max-w-[1200px] px-6 pb-10 pt-8">
          <h1 className="display max-w-[820px] text-[44px] sm:text-[64px]">
            Outbound that sounds like you, at team scale
          </h1>
          <p className="mt-5 max-w-[560px] text-[17px] leading-relaxed text-muted">
            Find the right people on LinkedIn, draft every invite, message and email with AI, approve each one, then
            work every reply from one inbox.
          </p>
          <div className="mt-8">
            <HeroPrompt />
          </div>
          <div className="mt-5 flex max-w-[600px] items-center justify-between text-sm">
            <span className="text-muted">Internal tool · invite only</span>
            <a href="#how" className="link inline-flex items-center gap-1.5">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor">
                <path d="M3 1.5v9l7-4.5z" />
              </svg>
              Try the demo
            </a>
          </div>
        </div>

        <div className="relative -mt-4 h-[300px] sm:h-[420px]">
          <PixelScene w={360} h={150} seed={11} planes={6} label="Paper planes crossing a dithered sky above a calm sea" />
        </div>
      </section>

      {/* Feature cards */}
      <section className="mx-auto grid max-w-[1200px] grid-cols-1 gap-8 px-6 py-20 md:grid-cols-3">
        <FeatureCard
          scene={<PixelScene w={160} h={90} seed={3} planes={1} sun={CARD_SUNS.a} horizon={0.62} />}
          overlay={
            <div className="grid grid-cols-2 gap-1">
              {["fintech", "series a", "london", "hiring"].map((t) => (
                <span key={t} className="bg-ink px-1.5 text-paper">
                  {t}
                </span>
              ))}
            </div>
          }
          caption="48 leads"
          action="Import list"
          title={["Find the", "right people"]}
          body="Import a Sales Navigator search or a CSV, enrich with Apollo or Clay, and skip anyone already in HubSpot."
        />
        <FeatureCard
          scene={<PixelScene w={160} h={90} seed={9} planes={2} sun={CARD_SUNS.b} horizon={0.6} />}
          overlay={
            <div className="w-[150px] border border-ink bg-paper">
              <div className="bg-ink px-1.5 text-paper">draft · step 2</div>
              <div className="p-1.5 text-ink">
                saw your post on
                <br />
                hiring in london…
              </div>
              <div className="flex gap-1 p-1.5 pt-0">
                <span className="bg-ink px-1 text-paper">approve</span>
                <span className="border border-ink px-1">edit</span>
              </div>
            </div>
          }
          caption="Review queue"
          action="Approve 41"
          title={["Write with AI,", "approve every word"]}
          body="Claude drafts from each lead's profile, recent posts, company data and your campaign brief. Nothing sends until a person approves it."
        />
        <FeatureCard
          scene={<PixelScene w={160} h={90} seed={21} planes={3} sun={CARD_SUNS.c} horizon={0.66} />}
          overlay={
            <div className="w-[150px] space-y-1">
              {[
                ["in", "interested"],
                ["@", "neutral"],
                ["in", "not now"],
              ].map(([c, s], i) => (
                <div key={i} className="flex justify-between border border-ink bg-paper px-1.5 text-ink">
                  <span>{c}</span>
                  <span>{s}</span>
                </div>
              ))}
            </div>
          }
          caption="Inbox"
          action="3 to reply"
          title={["One inbox for", "LinkedIn and email"]}
          body="Replies arrive tagged by intent, with a drafted response ready. Interested leads ping Slack and sync to HubSpot."
        />
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto max-w-[1200px] scroll-mt-10 px-6 pb-24">
        <h2 className="display text-[40px] sm:text-[48px]">From a search to a live campaign in four steps</h2>
        <p className="mt-3 text-muted">Build a list, draft, approve, send. Every step stays inside your limits.</p>
        <div className="mt-10">
          <HowItWorks />
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 font-mono text-[13px] text-muted">
          <span>LinkedIn · Gmail · Outlook · HubSpot · Slack</span>
          <span className="flex gap-5 font-sans text-sm text-ink">
            <a href="#funnel" className="link">
              Campaign stats
            </a>
            <a href="#safety" className="link inline-flex items-center gap-1">
              Limits and safety <Arrow />
            </a>
          </span>
        </div>
      </section>

      {/* Funnel band */}
      <section id="funnel" className="bg-fill py-24">
        <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-12 px-6 md:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
          <div>
            <h2 className="display text-[40px] sm:text-[48px]">See what lands</h2>
            <p className="mt-4 text-[15px]">Every campaign reports where leads drop off, step by step.</p>
            <dl className="mt-8 space-y-2 text-[13px]">
              {[
                ["Campaign", "fintech-founders"],
                ["Senders", "3 LinkedIn · 2 mailboxes"],
                ["Window", "Mon–Fri 09:00–17:30"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-line pb-2">
                  <dt className="text-muted">{k}</dt>
                  <dd className="font-mono">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <div className="flex justify-between border-b border-[#c4c4c4] pb-2 text-[13px] text-muted">
              <span>Sample campaign · 30 days</span>
              <span>Leads · rate</span>
            </div>
            <table className="w-full text-sm">
              <tbody>
                {[
                  ["Enrolled", 240, "100%"],
                  ["Invites sent", 236, "98%"],
                  ["Accepted", 118, "50%"],
                  ["Messages sent", 112, "47%"],
                  ["Emails sent", 96, "40%"],
                  ["Replied", 41, "17%"],
                  ["Interested", 19, "8%"],
                  ["Booked", 9, "4%"],
                ].map(([label, n, rate], i) => {
                  const hi = label === "Booked";
                  return (
                    <tr key={label as string} className={hi ? "font-medium" : ""}>
                      <td className="w-8 py-2.5 font-mono text-[12px] text-muted">{i + 1}</td>
                      <td className="py-2.5">{label}</td>
                      <td className="py-2.5">{hi && <span className="font-pixel text-[10px]">▲ goal</span>}</td>
                      <td className="py-2.5 text-right font-mono">{n}</td>
                      <td className="w-20 py-2.5 text-right font-mono">{rate}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Safety */}
      <section id="safety" className="mx-auto max-w-[1200px] scroll-mt-10 px-6 py-24">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="display text-[40px] sm:text-[48px]">Careful by default</h2>
          <span className="text-sm text-muted">Limits can be lowered or raised, never switched off.</span>
        </div>
        <div className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-3">
          <Meter title="LinkedIn invites today" used={18} max={20} note="Warm-up: day 6 of 6 · next send 10:42" />
          <Meter title="LinkedIn messages today" used={31} max={50} note="45–180s between actions" />
          <Meter title="Emails today · mailbox" used={22} max={40} note="Main work mailbox · in your window" />
        </div>
        <div className="mt-12 grid grid-cols-1 gap-px bg-line md:grid-cols-4">
          {[
            ["Suppressions", "Customers, open deals, opt-outs and anyone contacted in the last 30 days are skipped."],
            ["Stop on reply", "Any reply on any channel stops the sequence and lands in the inbox."],
            ["Human approval", "Every AI-written message waits for a person before it sends."],
            ["Sending window", "Mon–Fri, 09:00–17:30 in the sender's timezone, with randomised gaps."],
          ].map(([t, b]) => (
            <div key={t} className="bg-paper p-5">
              <div className="font-medium">{t}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">{b}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Final CTA */}
      <section className="relative overflow-hidden">
        <div className="mx-auto max-w-[1200px] px-6 pt-10">
          <h2 className="display text-[48px] sm:text-[64px]">Clear for takeoff</h2>
          <p className="mt-3 text-muted">Connect a LinkedIn account and a mailbox. Your first campaign takes about 15 minutes.</p>
          <div className="mt-8 flex gap-3">
            <ButtonLink href="/sign-in" size="lg">
              Sign in <Arrow />
            </ButtonLink>
            <ButtonLink href="#how" variant="secondary" size="lg">
              See how it works
            </ButtonLink>
          </div>
        </div>
        <div className="h-[260px] sm:h-[340px]">
          <PixelScene w={360} h={130} seed={42} planes={5} horizon={0.55} label="Paper planes heading toward the horizon" />
        </div>
      </section>

      <footer className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 border-t border-line px-6 py-8 text-[13px] text-muted">
        <span className="flex items-center gap-3 text-ink">
          <Logo size={18} />
        </span>
        <span>Internal GTM tool · LinkedIn and email outreach with human approval</span>
        <span className="flex gap-5">
          <Link href="/sign-in" className="link">
            Sign in
          </Link>
          <a href="#safety" className="link">
            Safety
          </a>
        </span>
      </footer>
    </main>
  );
}

function FeatureCard({
  scene,
  overlay,
  caption,
  action,
  title,
  body,
}: {
  scene: React.ReactNode;
  overlay: React.ReactNode;
  caption: string;
  action: string;
  title: [string, string];
  body: string;
}) {
  return (
    <article>
      <div className="relative aspect-[16/9] overflow-hidden bg-fill">
        {scene}
        <div className="absolute inset-0 flex items-center justify-center font-pixel text-[9px] leading-[13px]">
          {overlay}
        </div>
      </div>
      <div className="flex items-center justify-between bg-fill px-3 py-2 text-[13px]">
        <span className="text-muted">{caption}</span>
        <span className="inline-flex items-center gap-1.5">
          {action} <Arrow className="size-3.5" />
        </span>
      </div>
      <h3 className="display mt-5 text-[30px] leading-[1.1]">
        {title[0]}
        <br />
        {title[1]}
      </h3>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">{body}</p>
    </article>
  );
}

function Meter({ title, used, max, note }: { title: string; used: number; max: number; note: string }) {
  const cells = 20;
  const on = Math.round((used / max) * cells);
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-sm">{title}</span>
        <span className="font-mono text-sm">
          {used} / {max}
        </span>
      </div>
      <div className="mt-3 flex gap-[3px]" aria-hidden>
        {Array.from({ length: cells }, (_, i) => (
          <span key={i} className={`h-4 flex-1 ${i < on ? "bg-ink" : "bg-fill"}`} />
        ))}
      </div>
      <p className="mt-2 font-mono text-[12px] text-muted">{note}</p>
    </div>
  );
}
