"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const NAV = [
  { href: "/home", label: "Home" },
  { href: "/leads", label: "Leads" },
  { href: "/campaigns", label: "Campaigns" },
  { href: "/approvals", label: "Approvals" },
  { href: "/inbox", label: "Inbox" },
  { href: "/analytics", label: "Analytics" },
  { href: "/senders", label: "Senders" },
  { href: "/settings", label: "Settings" },
];

export function NavLinks({ path, counts }: { path: string; counts?: Record<string, number> }) {
  return (
    <nav className="mt-8 flex flex-col gap-0.5 text-sm">
      {NAV.map((n) => {
        const active = path === n.href || path.startsWith(n.href + "/");
        return (
          <Link
            key={n.href}
            href={n.href}
            className={cn(
              "flex h-8 items-center px-2 transition-colors",
              active ? "bg-fill font-medium" : "text-muted hover:bg-fill hover:text-ink",
            )}
          >
            <span className="flex-1">{n.label}</span>
            {!!counts?.[n.href] && <span className="font-mono text-[11px] text-ink">{counts[n.href]}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

export function ActiveNav({ counts }: { counts?: Record<string, number> }) {
  return <NavLinks path={usePathname()} counts={counts} />;
}
