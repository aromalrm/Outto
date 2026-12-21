"use client";

import { useEffect, useState } from "react";
import { PixelScene } from "@/components/pixel/scene";
import { cn } from "@/lib/cn";

const STEPS = [
  {
    title: "Build a list",
    cmd: "leads import --sales-nav <search-url>",
    run: "Import list",
    status: "Importing 60 leads · 12 skipped (already in HubSpot)",
    stat: "48 leads",
  },
  {
    title: "Draft every touch",
    cmd: "campaign draft --brief fintech-founders",
    run: "Draft messages",
    status: "Claude drafted 48 invites and 48 follow-ups",
    stat: "96 drafts",
  },
  {
    title: "Approve in one pass",
    cmd: "approvals review --campaign fintech-founders",
    run: "Open queue",
    status: "41 approved · 5 edited · 2 discarded",
    stat: "46 approved",
  },
  {
    title: "Send within limits",
    cmd: "campaign launch --window mon-fri 09:00-17:30",
    run: "Launch",
    status: "Sending · invites today 18 / 20 · next send 10:42",
    stat: "Live",
  },
] as const;

const SUN = { x: 0.68, y: 0.38, r: 0.07 };

export function HowItWorks() {
  const [step, setStep] = useState(0);
  const [ran, setRan] = useState<boolean[]>(() => STEPS.map(() => false));
  const [busy, setBusy] = useState(false);
  const s = STEPS[step];

  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => {
      setBusy(false);
      setRan((r) => r.map((v, i) => (i === step ? true : v)));
    }, 900);
    return () => clearTimeout(t);
  }, [busy, step]);

  return (
    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="flex flex-col bg-fill p-6 md:p-8">
        <div className="flex items-center justify-between text-[13px] text-muted">
          <span>Interactive demo · nothing is sent</span>
          <span className="font-mono">
            Step {step + 1} of {STEPS.length}
          </span>
        </div>
        <h3 className="display mt-6 text-[32px]">{s.title}</h3>
        <p className="mt-2 font-mono text-[13px]">
          <span className="text-faint">$ </span>
          {s.cmd}
        </p>
        <div className="mt-6 flex gap-2">
          <button
            onClick={() => (ran[step] ? setStep((step + 1) % STEPS.length) : setBusy(true))}
            disabled={busy}
            className="inline-flex h-10 items-center gap-2 bg-ink px-5 text-sm font-medium text-paper hover:bg-[#222] disabled:bg-muted"
          >
            <PlayIcon />
            {busy ? "Running…" : ran[step] ? (step === STEPS.length - 1 ? "Start over" : "Next step") : s.run}
          </button>
        </div>
        <ol className="mt-auto space-y-1 pt-10 text-[13px]">
          {STEPS.map((st, i) => (
            <li key={st.title}>
              <button
                onClick={() => setStep(i)}
                className={cn(
                  "flex w-full items-center justify-between py-1 text-left",
                  i === step ? "font-medium" : "text-muted hover:text-ink",
                )}
              >
                <span>
                  <span className="mr-3 font-mono">{String(i + 1).padStart(2, "0")}</span>
                  {st.title}
                </span>
                <span className="font-mono text-[12px]">{ran[i] ? st.stat : "—"}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className="relative flex min-h-[320px] flex-col bg-ink text-paper">
        <div className="relative flex-1 overflow-hidden">
          <PixelScene w={240} h={130} seed={31 + step} planes={2 + step} invert fadeBottom={false} sun={SUN} />
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="w-full max-w-[300px] border border-paper bg-ink font-pixel text-[10px] leading-[14px]">
              <div className="bg-paper px-2 text-ink">outto / {s.title.toLowerCase()}</div>
              <div className="space-y-1 p-3">
                {ran[step] ? (
                  s.status.split(" · ").map((l) => <div key={l}>{l}</div>)
                ) : busy ? (
                  <div>working…</div>
                ) : (
                  <div>press “{s.run.toLowerCase()}”</div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-[#333] px-4 py-2.5 font-mono text-[12px]">
          <span>
            <span className={cn("mr-2 inline-block size-1.5 rounded-full", busy ? "bg-paper animate-pulse" : "bg-faint")} />
            {busy ? "Running" : ran[step] ? "Done" : "Ready"}
          </span>
          <span className="text-faint">{ran.filter(Boolean).length} / 4 steps</span>
        </div>
      </div>
    </div>
  );
}

function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M3.5 2.5v9l7.5-4.5z" />
    </svg>
  );
}
