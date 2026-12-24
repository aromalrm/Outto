import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { currentBrand } from "@/lib/brand/brand";
import { BrandLogo, BrandStyle } from "@/components/app/brand";
import { PixelScene } from "@/components/pixel/scene";
import { Wizard } from "./wizard";

export async function generateMetadata(): Promise<Metadata> {
  return { title: { absolute: `Set up · ${(await currentBrand()).name}` } };
}

const SUN = { x: 0.7, y: 0.36, r: 0.08 };

export default function OnboardingPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  return (
    <main className="grid min-h-screen grid-cols-1 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <div className="flex flex-col px-8 py-8 sm:px-14">
        <Suspense fallback={<div className="h-[29px]" />}>
          <BrandStyle />
          <Link href="/home" aria-label="Home" className="flex h-[29px] items-center">
            <BrandLogo size={22} />
          </Link>
        </Suspense>
        <div className="mx-auto w-full max-w-[520px] flex-1 pt-16">
          <Suspense fallback={<div className="h-[360px] bg-fill" />}>
            <Wizard searchParams={searchParams} />
          </Suspense>
        </div>
      </div>
      <div className="relative hidden flex-col bg-ink lg:flex">
        <div className="flex-1">
          <PixelScene w={200} h={260} seed={77} planes={5} horizon={0.66} invert fadeBottom={false} sun={SUN} />
        </div>
        <div className="border-t border-[#333] px-6 py-3 font-mono text-[12px] text-faint">
          Accounts warm up gradually · nothing sends without approval
        </div>
      </div>
    </main>
  );
}
