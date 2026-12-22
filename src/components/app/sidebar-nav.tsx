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
  { href: "/senders", label: "Senders" },
  { href: "/settings", label: "Settings" },
];

export function NavLinks({ path }: { path: string }) {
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
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function ActiveNav() {
  return <NavLinks path={usePathname()} />;
}
