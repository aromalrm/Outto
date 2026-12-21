"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";

const TABS = {
  Leads: "find 60 Series A fintech founders in London who posted about hiring",
  Campaign: "invite, wait until connected, message on day 2, email on day 6",
  Replies: "draft a reply to everyone who said “interested” this week",
} as const;

type Tab = keyof typeof TABS;

export function HeroPrompt() {
  const [tab, setTab] = useState<Tab>("Leads");
  const [copied, setCopied] = useState(false);

  return (
    <div className="w-full max-w-[600px]">
      <div className="flex text-[13px]" role="tablist">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "h-8 px-4 transition-colors",
              tab === t ? "bg-ink text-paper" : "text-ink hover:bg-fill",
            )}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="flex items-stretch border border-ink bg-paper">
        <div className="flex min-w-0 flex-1 items-center gap-2 px-4 py-3 font-mono text-[13px]">
          <span className="text-faint">&gt;</span>
          <span className="truncate">{TABS[tab]}</span>
        </div>
        <button
          onClick={() => {
            navigator.clipboard?.writeText(TABS[tab]);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="flex items-center gap-2 border-l border-ink px-4 text-[13px] hover:bg-fill"
        >
          <CopyIcon />
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function CopyIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden fill="none" stroke="currentColor">
      <rect x="4.5" y="4.5" width="8" height="8" />
      <path d="M2.5 9.5v-7h7" />
    </svg>
  );
}
