import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { BrandLogo, BrandName, BrandStyle } from "@/components/app/brand";
import { currentBrand } from "@/lib/brand/brand";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
  const b = await currentBrand();
  return { title: { absolute: `Sign in · ${b.name}` }, ...(b.favicon ? { icons: { icon: b.favicon } } : {}) };
}

export default function SignInPage() {
  return (
    <main className="flex min-h-screen items-start justify-center px-6 pt-[14vh]">
      <div className="w-full max-w-[384px]">
        <Suspense fallback={<div className="h-[42px]" />}>
          <BrandStyle />
          <Link href="/" aria-label="Home" className="flex h-[42px] items-center">
            <BrandLogo size={40} />
          </Link>
          <h1 className="display mt-8 text-[24px]">
            Sign in to <BrandName />
          </h1>
        </Suspense>
        <Suspense fallback={<div className="mt-8 h-[220px] bg-fill" />}>
          <SignInForm />
        </Suspense>
        <p className="mt-10 text-[12px] leading-relaxed text-muted">
          This workspace is invite-only. By continuing, you agree to follow your team&apos;s outreach policy and the sending
          limits set for each account.
        </p>
      </div>
    </main>
  );
}
