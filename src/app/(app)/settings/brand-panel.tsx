"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  addCustomDomain,
  checkCustomDomain,
  clearBrandImage,
  removeCustomDomain,
  saveBranding,
  uploadBrandImage,
} from "@/lib/services/brand-actions";

export type BrandSettings = { name: string | null; accent: string | null; logo: string | null; favicon: string | null };
export type DomainRow = { hostname: string; status: "pending" | "active" | "error"; dns: { type: string; name: string; value: string; why: string }[]; detail: string | null };

export function BrandPanel({ brand, domains, domainsReady }: { brand: BrandSettings; domains: DomainRow[]; domainsReady: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [name, setName] = useState(brand.name ?? "");
  const [accent, setAccent] = useState(brand.accent ?? "");
  const [host, setHost] = useState("");

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done?: () => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? null : (r.error ?? "Something went wrong."));
      if (r.ok) {
        done?.();
        router.refresh();
      }
    });

  const changed = name !== (brand.name ?? "") || accent !== (brand.accent ?? "");

  return (
    <div>
      <p className="mt-1 text-sm text-muted">
        Show your agency&apos;s name, logo and colour instead of Outto&apos;s, for everyone in the organization, and on your own domain.
      </p>

      <form
        className="mt-4 grid max-w-[560px] grid-cols-[140px_1fr] items-center gap-x-4 gap-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveBranding({ name, accent }));
        }}
      >
        <label htmlFor="brand-name" className="text-muted">
          Name
        </label>
        <Input id="brand-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Outto" />
        <label htmlFor="brand-accent" className="text-muted">
          Colour
        </label>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Pick a colour"
            value={/^#[0-9a-fA-F]{6}$/.test(accent) ? accent : "#060606"}
            onChange={(e) => setAccent(e.target.value)}
            className="h-9 w-10 cursor-pointer bg-fill p-1"
          />
          <Input id="brand-accent" value={accent} onChange={(e) => setAccent(e.target.value.trim())} placeholder="#060606" className="w-[120px] font-mono" />
          {accent && (
            <button type="button" className="link text-[12px]" onClick={() => setAccent("")}>
              Default
            </button>
          )}
        </div>
        <span />
        <div>
          <Button disabled={pending || !changed}>Save</Button>
        </div>
      </form>

      <div className="mt-5 grid max-w-[560px] grid-cols-[140px_1fr] gap-x-4 gap-y-4 text-sm">
        <ImageField label="Logo" hint="PNG, JPEG or WebP, under 1 MB. Shown about 26 px tall." kind="logo" url={brand.logo} pending={pending} run={run} />
        <ImageField label="Favicon" hint="Square PNG or ICO, 64 px or more." kind="favicon" url={brand.favicon} pending={pending} run={run} />
      </div>

      <h3 className="mt-8 text-[13px] font-medium">Your domains</h3>
      {!domainsReady ? (
        <p className="mt-1 text-[13px] text-muted">
          Set VERCEL_API_TOKEN and VERCEL_PROJECT_ID (and VERCEL_TEAM_ID for a team project) on the deployment to add domains.
        </p>
      ) : (
        <>
          <p className="mt-1 text-[13px] text-muted">
            Use a subdomain such as app.youragency.com. Add the DNS records shown, then check. HTTPS is set up for you once the domain points here.
          </p>
          <div className="mt-3 divide-y divide-line">
            {domains.map((d) => (
              <div key={d.hostname} className="py-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[13px]">{d.hostname}</span>
                    <Badge tone={d.status === "active" ? "solid" : d.status === "error" ? "outline" : "muted"}>
                      {d.status === "active" ? "Live" : d.status === "error" ? "Problem" : "Waiting for DNS"}
                    </Badge>
                  </div>
                  <span className="space-x-3 text-[12px]">
                    {d.status !== "active" && (
                      <button className="link" disabled={pending} onClick={() => run(() => checkCustomDomain({ hostname: d.hostname }))}>
                        Check again
                      </button>
                    )}
                    <button
                      className="link"
                      disabled={pending}
                      onClick={() => {
                        if (window.confirm(`Remove ${d.hostname}? People using it will need the Outto address instead.`)) run(() => removeCustomDomain({ hostname: d.hostname }));
                      }}
                    >
                      Remove
                    </button>
                  </span>
                </div>
                {d.detail && <p className="mt-1 text-[12px]">{d.detail}</p>}
                {d.status !== "active" && d.dns.length > 0 && (
                  <table className="mt-2 w-full font-mono text-[12px]">
                    <thead>
                      <tr className="text-left text-muted">
                        <th className="py-1 font-normal">Type</th>
                        <th className="py-1 font-normal">Name</th>
                        <th className="py-1 font-normal">Value</th>
                        <th className="py-1 font-normal" />
                      </tr>
                    </thead>
                    <tbody>
                      {d.dns.map((r, i) => (
                        <tr key={i}>
                          <td className="py-1 pr-3">{r.type}</td>
                          <td className="py-1 pr-3">{r.name}</td>
                          <td className="break-all py-1 pr-3">{r.value}</td>
                          <td className="py-1 font-sans text-muted">{r.why}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </div>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => addCustomDomain({ hostname: host }), () => setHost(""));
            }}
          >
            <Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="app.youragency.com" className="w-[280px]" aria-label="Domain" />
            <Button disabled={pending || !host.trim()}>Add domain</Button>
          </form>
        </>
      )}
      {msg && <p className="mt-2 text-[13px]">{msg}</p>}
    </div>
  );
}

function ImageField({
  label,
  hint,
  kind,
  url,
  pending,
  run,
}: {
  label: string;
  hint: string;
  kind: "logo" | "favicon";
  url: string | null;
  pending: boolean;
  run: (fn: () => Promise<{ ok: boolean; error?: string }>) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <span className="pt-1 text-muted">{label}</span>
      <div>
        <div className="flex items-center gap-3">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- uploaded brand image
            <img src={url} alt={label} className={kind === "logo" ? "h-[26px] w-auto max-w-[180px] object-contain" : "h-8 w-8 object-contain"} />
          ) : (
            <span className="text-[13px] text-faint">None</span>
          )}
          <input
            ref={ref}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const form = new FormData();
              form.set("kind", kind);
              form.set("file", file);
              e.target.value = "";
              run(() => uploadBrandImage(form));
            }}
          />
          <button type="button" className="link text-[12px]" disabled={pending} onClick={() => ref.current?.click()}>
            {url ? "Replace" : "Upload"}
          </button>
          {url && (
            <button type="button" className="link text-[12px]" disabled={pending} onClick={() => run(() => clearBrandImage({ kind }))}>
              Remove
            </button>
          )}
        </div>
        <p className="mt-1 text-[12px] text-faint">{hint}</p>
      </div>
    </>
  );
}
