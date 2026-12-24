import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { saveProfile, goToStep, finishOnboarding } from "@/lib/onboarding/actions";
import { connectSender } from "@/lib/services/actions";
import { Arrow, Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ACTION_LABEL, DEFAULT_LIMITS, WARMUP, type Action } from "@/lib/limits";
import { integrationStatus } from "@/lib/integrations";
import { unipileConfigured } from "@/lib/env";
import { cn } from "@/lib/cn";

const STEPS = ["Profile", "Connect LinkedIn", "Connect mailbox", "Integrations and first leads"];

const TIMEZONES = [
  "UTC", "Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Amsterdam", "Asia/Kolkata", "Asia/Dubai",
  "Asia/Singapore", "Australia/Sydney", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
  "America/Sao_Paulo",
];

export async function Wizard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (user.onboarded_at && !sp.step) redirect("/home");
  const step = Math.min(4, Math.max(1, Number(sp.step) || user.onboarding_step));

  const supabase = await createClient();
  const { data: senders } = await supabase
    .from("sender_accounts")
    .select("id, channel, display_name, handle, status")
    .eq("owner_user_id", user.id)
    .neq("status", "disconnected");
  const linkedin = senders?.find((s) => s.channel === "linkedin");
  const mailbox = senders?.find((s) => s.channel === "email");

  return (
    <div>
      <div className="flex items-center justify-between font-mono text-[12px] text-muted">
        <span>
          Step {step} of {STEPS.length}
        </span>
        {step > 1 && step < 4 && (
          <form action={goToStep}>
            <input type="hidden" name="step" value={step + 1} />
            <button className="link font-sans text-[13px] text-ink">Skip for now</button>
          </form>
        )}
      </div>
      <div className="mt-3 flex gap-1" aria-hidden>
        {STEPS.map((_, i) => (
          <span key={i} className={cn("h-1 flex-1", i < step ? "bg-ink" : "bg-fill")} />
        ))}
      </div>

      <h1 className="display mt-10 text-[36px]">{STEPS[step - 1]}</h1>

      {(sp.error || sp.connect_error) && (
        <p role="alert" className="mt-4 border-l-2 border-ink pl-3 text-[13px]">
          {sp.error ?? (sp.connect_error === "1" ? "Connection didn't complete. Try again." : sp.connect_error)}
        </p>
      )}

      {step === 1 && (
        <form action={saveProfile} className="mt-8 space-y-5">
          <p className="text-sm text-muted">Your name and timezone set your sending window: Mon–Fri, 09:00–17:30 local time.</p>
          <div>
            <Label htmlFor="full_name">Full name</Label>
            <Input id="full_name" name="full_name" required defaultValue={user.full_name ?? ""} placeholder="e.g. Sam Rivera" />
          </div>
          <div>
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" defaultValue={user.title ?? ""} placeholder="e.g. Founding GTM" />
          </div>
          <div>
            <Label htmlFor="timezone">Timezone</Label>
            <Select id="timezone" name="timezone" defaultValue={user.timezone}>
              {TIMEZONES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </div>
          <Button size="lg">
            Continue <Arrow />
          </Button>
        </form>
      )}

      {step === 2 && (
        <ConnectStep
          channel="linkedin"
          connected={linkedin}
          intro="Connect the LinkedIn account you'll send from. Unipile handles the login; Outto never sees your password."
          actions={["invite", "message", "profile_view"]}
        />
      )}

      {step === 3 && (
        <ConnectStep
          channel="email"
          connected={mailbox}
          intro="Connect your work Gmail or Outlook. Follow-up emails go out from your real mailbox, in your thread."
          actions={["email"]}
        />
      )}

      {step === 4 && (
        <div className="mt-8">
          <div className="divide-y divide-line">
            {integrationStatus()
              .filter((i) => ["HubSpot", "Slack", "Apollo", "Anthropic"].includes(i.name))
              .map((i) => (
                <div key={i.name} className="flex items-center justify-between py-2.5 text-sm">
                  <span>
                    {i.name} <span className="text-muted">· {i.purpose}</span>
                  </span>
                  <Badge tone={i.configured ? "solid" : "muted"}>{i.configured ? "Ready" : "Admin sets up"}</Badge>
                </div>
              ))}
          </div>
          <form action={finishOnboarding} className="mt-8 space-y-4">
            <div>
              <Label htmlFor="sales_nav_url">First leads (optional): a Sales Navigator or LinkedIn search URL</Label>
              <Input id="sales_nav_url" name="sales_nav_url" placeholder="https://www.linkedin.com/sales/search/people?query=…" />
            </div>
            <div>
              <Label htmlFor="list_name">List name</Label>
              <Input id="list_name" name="list_name" placeholder="e.g. Fintech founders, London" />
            </div>
            <p className="text-[13px] text-muted">CSV import is on the Leads page.</p>
            <Button size="lg">
              Finish setup <Arrow />
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}

function ConnectStep({
  channel,
  connected,
  intro,
  actions,
}: {
  channel: "linkedin" | "email";
  connected?: { display_name: string | null; handle: string | null; status: string };
  intro: string;
  actions: Action[];
}) {
  const next = channel === "linkedin" ? 3 : 4;
  return (
    <div className="mt-8">
      <p className="text-sm text-muted">{intro}</p>

      {connected ? (
        <div className="mt-6 flex items-center justify-between bg-fill p-4">
          <div>
            <div className="font-medium">{connected.display_name ?? connected.handle}</div>
            <div className="font-mono text-[12px] text-muted">{connected.handle}</div>
          </div>
          <Badge tone={connected.status === "ok" ? "solid" : "muted"}>{connected.status === "ok" ? "Live" : "Connecting"}</Badge>
        </div>
      ) : (
        <form action={connectSender} className="mt-6">
          <input type="hidden" name="channel" value={channel} />
          <input type="hidden" name="returnTo" value={`/onboarding?step=${next - 1}`} />
          <Button size="lg" disabled={!unipileConfigured}>
            {channel === "linkedin" ? "Connect LinkedIn" : "Connect Gmail or Outlook"} <Arrow />
          </Button>
          {!unipileConfigured && (
            <p className="mt-2 font-mono text-[12px] text-muted">Unipile isn&apos;t configured yet. Skip, and an admin can finish setup.</p>
          )}
        </form>
      )}

      <div className="mt-8">
        <div className="text-[13px] text-muted">Daily limits and warm-up</div>
        <table className="mt-2 w-full text-sm">
          <tbody className="divide-y divide-line">
            {actions.map((a) => {
              const cap = DEFAULT_LIMITS[channel][a]!;
              const w = WARMUP[a];
              return (
                <tr key={a}>
                  <td className="py-2">{ACTION_LABEL[a]}</td>
                  <td className="py-2 text-right font-mono text-[13px]">
                    {cap.daily}/day{cap.weekly ? ` · ${cap.weekly}/wk` : ""}
                  </td>
                  <td className="py-2 text-right font-mono text-[12px] text-muted">
                    {w ? `starts ${w.start}, +${w.step}/day` : "no ramp"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {connected && (
        <form action={goToStep} className="mt-8">
          <input type="hidden" name="step" value={next} />
          <Button size="lg">
            Continue <Arrow />
          </Button>
        </form>
      )}
    </div>
  );
}
