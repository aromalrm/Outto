import { Suspense } from "react";
import Link from "next/link";
import { Logo } from "@/components/ui/logo";
import { SignInForm } from "./sign-in-form";

export const metadata = { title: "Sign in · Outto" };

export default function SignInPage() {
  return (
    <main className="flex min-h-screen items-start justify-center px-6 pt-[14vh]">
      <div className="w-full max-w-[384px]">
        <Link href="/" aria-label="Outto home">
          <Logo size={40} />
        </Link>
        <h1 className="display mt-8 text-[24px]">Sign in to Outto</h1>
        <Suspense fallback={<div className="mt-8 h-[220px] bg-fill" />}>
          <SignInForm />
        </Suspense>
        <p className="mt-10 text-[12px] leading-relaxed text-muted">
          Outto is invite-only. By continuing, you agree to follow your team&apos;s outreach policy and the sending
          limits set for each account.
        </p>
      </div>
    </main>
  );
}
