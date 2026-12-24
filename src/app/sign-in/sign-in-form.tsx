"use client";

import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { signInWithEmail, signInWithGoogle } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function SignInForm() {
  const params = useSearchParams();
  const next = params.get("next") ?? "/home";
  const urlError = params.get("error");
  const setup = params.get("setup");
  const [state, action, pending] = useActionState(signInWithEmail, undefined);

  if (state?.sent) {
    return (
      <div className="mt-8 bg-fill p-5 text-sm leading-relaxed">
        <div className="font-medium">Check your inbox</div>
        <p className="mt-1 text-muted">
          We sent a sign-in link to <span className="font-mono text-ink">{state.sent}</span>. It expires in one hour.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-8">
      {setup && (
        <p className="mb-4 bg-fill p-3 font-mono text-[12px] leading-relaxed">
          Setup needed: add the Supabase keys from .env.example, then reload.
        </p>
      )}
      <form action={signInWithGoogle}>
        <input type="hidden" name="next" value={next} />
        <Button type="submit" className="w-full">
          <GoogleMark /> Continue with Google
        </Button>
      </form>

      <div className="my-5 flex items-center gap-3 text-[12px] text-faint">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>

      <form action={action} className="space-y-2">
        <input type="hidden" name="next" value={next} />
        <Input name="email" type="email" required autoComplete="email" placeholder="e.g. you@company.com" aria-label="Work email" />
        <Button type="submit" variant="secondary" className="w-full" disabled={pending}>
          <MailIcon /> {pending ? "Sending link…" : "Continue with email"}
        </Button>
      </form>

      {(state?.error || urlError) && (
        <p role="alert" className="mt-4 border-l-2 border-ink pl-3 text-[13px]">
          {state?.error ?? urlError}
        </p>
      )}
    </div>
  );
}

function GoogleMark() {
  // Monochrome "G" to stay inside the black-and-white palette.
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M13.6 8.2H8.2M13.6 8.2A5.6 5.6 0 1 1 12 4.2" />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden fill="none" stroke="currentColor">
      <rect x="1.5" y="3" width="11" height="8" />
      <path d="M1.5 3.5 7 8l5.5-4.5" />
    </svg>
  );
}
