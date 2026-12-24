import { Suspense } from "react";
import Link from "next/link";
import { BrandLogo } from "./brand";
import { ActiveNav, NavLinks } from "./sidebar-nav";
import { navCounts } from "@/lib/services/nav-actions";

async function NavWithCounts() {
  return <ActiveNav counts={await navCounts()} />;
}

export function Sidebar({ footer }: { footer: React.ReactNode }) {
  return (
    <aside className="sticky top-0 flex h-screen w-[220px] shrink-0 flex-col border-r border-line bg-paper px-3 py-5">
      <Link href="/home" className="flex h-[26px] items-center px-2" aria-label="Home">
        <Suspense fallback={null}>
          <BrandLogo size={20} />
        </Suspense>
      </Link>
      {/* The active-state highlight reads the URL, so it streams in; the static links are in the shell. */}
      <Suspense fallback={<NavLinks path="" />}>
        <NavWithCounts />
      </Suspense>
      <div className="mt-auto">{footer}</div>
    </aside>
  );
}
