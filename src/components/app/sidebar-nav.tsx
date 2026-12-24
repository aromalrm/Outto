"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { navCounts } from "@/lib/services/nav-actions";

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
              active ? "bg-fill font-medium shadow-[inset_2px_0_0_var(--accent)]" : "text-muted hover:bg-fill hover:text-ink",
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

/** The layout doesn't re-render on navigation, so counts refresh on page change, focus and every minute. */
export function ActiveNav({ counts: initial }: { counts?: Record<string, number> }) {
  const path = usePathname();
  const [counts, setCounts] = useState(initial);
  useEffect(() => {
    let live = true;
    const load = () => {
      navCounts()
        .then((c) => {
          if (live) setCounts(c);
        })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, 60_000);
    const onFocus = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [path]);
  return <NavLinks path={path} counts={counts} />;
}
