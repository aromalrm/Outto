"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const TABS = [
  { href: "", label: "Sequence" },
  { href: "/leads", label: "Leads" },
  { href: "/brief", label: "Brief" },
  { href: "/senders", label: "Senders" },
];

export function TabLinks({ base, path }: { base: string; path: string }) {
  return (
    <nav className="mt-5 flex gap-1 border-b border-line text-sm">
      {TABS.map((t) => {
        const href = base + t.href;
        const active = path === href;
        return (
          <Link
            key={t.label}
            href={href}
            className={cn("-mb-px border-b-2 px-3 py-2", active ? "border-ink font-medium" : "border-transparent text-muted hover:text-ink")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function CampaignTabs({ base }: { base: string }) {
  return <TabLinks base={base} path={usePathname()} />;
}
