import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { BrandLogo, BrandName, BrandStyle } from "@/components/app/brand";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { requireUser, requireWorkspace } from "@/lib/session";
import { redirectWith } from "@/lib/oauth/core";
import { checkAuthorize, originFrom, type AuthorizeParams } from "@/lib/oauth/server";
import { decideAuthorization } from "@/lib/oauth/consent-actions";

export const metadata: Metadata = { title: "Connect an app" };

type Search = Promise<Record<string, string | string[] | undefined>>;

async function Consent({ searchParams }: { searchParams: Search }) {
  const raw = await searchParams;
  const one = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : undefined);
  if (one("error")) return <p className="mt-6 text-sm">{one("error")}</p>;

  const p: AuthorizeParams = {
    client_id: one("client_id"),
    redirect_uri: one("redirect_uri"),
    response_type: one("response_type"),
    code_challenge: one("code_challenge"),
    code_challenge_method: one("code_challenge_method"),
    state: one("state"),
    scope: one("scope"),
    resource: one("resource"),
  };
  const origin = originFrom(await headers());
  const check = await checkAuthorize(p, origin);
  if (!check.ok && check.fatal) return <p className="mt-6 text-sm">{check.message}</p>;
  if (!check.ok) redirect(redirectWith(check.redirectUri, { error: check.error, error_description: check.message, state: p.state, iss: origin }));

  const [me, ws] = await Promise.all([requireUser(), requireWorkspace()]);
  const name = check.client.client_name ?? "An app";
  const returnHost = (() => {
    try {
      const u = new URL(check.redirectUri);
      return u.host || u.protocol;
    } catch {
      return check.redirectUri;
    }
  })();
  const open = ws.all.filter((w) => !w.archived_at);

  return (
    <form action={decideAuthorization} className="mt-6">
      <h1 className="display text-[24px]">
        Connect {name} to <BrandName />?
      </h1>
      <p className="mt-3 text-sm">
        It will work as <span className="font-medium">{me.full_name ?? me.email}</span> in the workspace you pick: read leads, campaigns, the inbox and
        analytics, import leads, change campaigns and prepare drafts. It can&apos;t send messages: every message is still approved by a person in Outto.
      </p>
      <p className="mt-2 text-[12px] text-muted">
        After you allow it you go back to <span className="font-mono">{returnHost}</span>. The name &quot;{name}&quot; is what the app calls itself.
        You can disconnect it any time in Settings → API keys.
      </p>
      {FIELDS.map((k) => p[k] && <input key={k} type="hidden" name={k} value={p[k]} />)}
      <label className="mt-5 block text-[12px] text-muted" htmlFor="workspace_id">
        Workspace
      </label>
      <Select id="workspace_id" name="workspace_id" defaultValue={ws.current.id} className="mt-1 w-full">
        {open.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </Select>
      <div className="mt-6 flex gap-2">
        <Button name="decision" value="allow">
          Allow
        </Button>
        <Button name="decision" value="deny" variant="secondary">
          Cancel
        </Button>
      </div>
    </form>
  );
}

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

export default function AuthorizePage({ searchParams }: { searchParams: Search }) {
  return (
    <main className="flex min-h-screen items-start justify-center px-6 pt-[14vh]">
      <div className="w-full max-w-[440px]">
        <Suspense fallback={<div className="h-[42px]" />}>
          <BrandStyle />
          <BrandLogo size={40} />
        </Suspense>
        <Suspense fallback={<div className="mt-6 h-[260px] bg-fill" />}>
          <Consent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
