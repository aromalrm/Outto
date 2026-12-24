import { Suspense } from "react";
import type { Metadata } from "next";
import { BrandStyle } from "@/components/app/brand";
import { BillingBanner } from "@/components/app/billing-banner";
import { currentBrand } from "@/lib/brand/brand";
import { Sidebar } from "@/components/app/sidebar";
import { UserMenu } from "@/components/app/user-menu";

export async function generateMetadata(): Promise<Metadata> {
  const b = await currentBrand();
  return { title: { default: b.name, template: `%s · ${b.name}` }, ...(b.favicon ? { icons: { icon: b.favicon } } : {}) };
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <Suspense fallback={null}>
        <BrandStyle />
      </Suspense>
      <Sidebar
        footer={
          <Suspense fallback={<div className="h-12" />}>
            <UserMenu />
          </Suspense>
        }
      />
      <main className="min-w-0 flex-1 px-10 py-8">
        <Suspense fallback={null}>
          <BillingBanner />
        </Suspense>
        <Suspense fallback={<div className="h-10 w-48 bg-fill" />}>{children}</Suspense>
      </main>
    </div>
  );
}
