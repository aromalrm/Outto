import { requireUser, requireWorkspace } from "@/lib/session";
import { WorkspacesPanel, type Seats } from "./workspaces-panel";
import { BrandPanel, type DomainRow } from "./brand-panel";
import { BillingPanel } from "./billing-panel";
import { listPrices } from "@/lib/billing/stripe";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { revokeInvite } from "@/lib/services/actions";
import { InviteForm } from "./invite-form";
import { integrationStatus } from "@/lib/integrations";
import { billingConfigured, env, vercelDomainsConfigured } from "@/lib/env";
import { InboxWebhooks } from "./inbox-webhooks";
import { HubspotPanel } from "./hubspot-panel";
import { loadHubspotPanel } from "@/lib/services/hubspot";
import { listApiKeys, listConnectedApps } from "@/lib/services/api-keys";
import { ConnectedApps } from "./connected-apps";
import { ApiKeys } from "./api-keys";
import { listClaySubroutines, recentClayRuns } from "@/lib/services/clay";
import { ClayPanel } from "./clay-panel";
import { WebhooksPanel, type DeliveryRow, type EndpointRow } from "./webhooks-panel";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const [me, ws] = await Promise.all([requireUser(), requireWorkspace()]);
  const supabase = await createClient();
  const [{ data: users }, { data: invites }, hubspot, apiKeys, clay, clayRuns, { data: org }, { data: access }, { data: seats }, { data: domains }, { data: hooks }, { data: deliveries }, apps] = await Promise.all([
    supabase.from("users").select("id, email, full_name, role, active, created_at").order("created_at"),
    me.role === "admin"
      ? supabase.from("invites").select("email, role, created_at").is("accepted_at", null).order("created_at")
      : Promise.resolve({ data: [] as { email: string; role: string; created_at: string }[] }),
    loadHubspotPanel(),
    listApiKeys(me.id),
    listClaySubroutines(),
    recentClayRuns(),
    supabase
      .from("organizations")
      .select("name, brand_name, brand_accent, brand_logo_url, brand_favicon_url, plan_status, linkedin_seats, plan_interval, plan_renews_at, trial_ends_at, cancel_at, stripe_customer_id")
      .maybeSingle(),
    me.role === "admin" ? supabase.from("workspace_members").select("user_id, workspace_id") : Promise.resolve({ data: [] as { user_id: string; workspace_id: string }[] }),
    supabase.rpc("seat_usage"),
    me.role === "admin" ? supabase.from("custom_domains").select("hostname, status, dns, detail").order("created_at") : Promise.resolve({ data: [] as DomainRow[] }),
    supabase.from("webhook_endpoints").select("id, url, description, events, status, status_detail, last_success_at").order("created_at"),
    me.role === "admin"
      ? supabase.from("webhook_deliveries").select("id, endpoint_id, event_type, status, attempts, last_status, last_error, created_at").order("created_at", { ascending: false }).limit(200)
      : Promise.resolve({ data: [] as DeliveryRow[] }),
    listConnectedApps(),
  ]);

  return (
    <div className="max-w-[900px]">
      <PageHeader title="Settings" description={`Team, workspaces and integrations. Integrations and API keys below belong to ${ws.current.name}.`} />

      {me.role === "admin" && (
        <section className="mt-8">
          <h2 className="display text-[22px]">Workspaces</h2>
          <WorkspacesPanel
            org={org?.name ?? "My organization"}
            workspaces={ws.all}
            current={ws.current.id}
            seats={seats as Seats | null}
            members={(users ?? []).map((u) => ({
              id: u.id,
              label: u.full_name ?? u.email,
              role: u.role,
              workspaceIds: (access ?? []).filter((a) => a.user_id === u.id).map((a) => a.workspace_id),
            }))}
          />
        </section>
      )}

      {me.role === "admin" && (
        <section id="billing" className="mt-12 scroll-mt-8">
          <h2 className="display text-[22px]">Billing</h2>
          {billingConfigured ? (
            <BillingPanel
              plan={{
                status: org?.plan_status ?? "none",
                seats: org?.linkedin_seats ?? null,
                used: (seats as Seats | null)?.used ?? 0,
                interval: org?.plan_interval ?? null,
                renewsAt: org?.plan_renews_at ?? null,
                trialEndsAt: org?.trial_ends_at ?? null,
                cancelAt: org?.cancel_at ?? null,
                hasCustomer: !!org?.stripe_customer_id,
              }}
              prices={await listPrices()}
              trialDays={env.stripeTrialDays}
              hasAnnual={!!env.stripePriceAnnual}
            />
          ) : (
            <p className="mt-1 text-[13px] text-muted">
              Billing is off: LinkedIn seats are unlimited. Set STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_MONTHLY to charge per account.
            </p>
          )}
        </section>
      )}

      {me.role === "admin" && (
        <section className="mt-12">
          <h2 className="display text-[22px]">Branding</h2>
          <BrandPanel
            brand={{ name: org?.brand_name ?? null, accent: org?.brand_accent ?? null, logo: org?.brand_logo_url ?? null, favicon: org?.brand_favicon_url ?? null }}
            domains={(domains ?? []) as DomainRow[]}
            domainsReady={vercelDomainsConfigured}
          />
        </section>
      )}

      <section className="mt-8">
        <h2 className="display text-[22px]">Team</h2>
        <table className="mt-3 w-full text-sm">
          <tbody className="divide-y divide-line">
            {users?.map((u) => (
              <tr key={u.id}>
                <td className="py-2.5">{u.full_name ?? "—"}</td>
                <td className="py-2.5 font-mono text-[13px] text-muted">{u.email}</td>
                <td className="py-2.5 text-right">
                  <Badge tone={u.role === "admin" ? "solid" : "outline"}>{u.role}</Badge>
                </td>
              </tr>
            ))}
            {invites?.map((i) => (
              <tr key={i.email} className="text-muted">
                <td className="py-2.5">Invited</td>
                <td className="py-2.5 font-mono text-[13px]">{i.email}</td>
                <td className="py-2.5 text-right">
                  <form action={revokeInvite} className="inline">
                    <input type="hidden" name="email" value={i.email} />
                    <button className="link text-[12px]">Revoke</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {me.role === "admin" && <InviteForm workspaces={ws.all.filter((w) => !w.archived_at)} current={ws.current.id} />}
      </section>

      <section className="mt-12">
        <h2 className="display text-[22px]">Integrations</h2>
        <p className="mt-1 text-sm text-muted">Keys are set as environment variables on the deployment.</p>
        <div className="mt-3 divide-y divide-line">
          {integrationStatus().map((i) => (
            <div key={i.name} className="flex items-center justify-between py-3 text-sm">
              <div>
                <div className="font-medium">{i.name}</div>
                <div className="text-[13px] text-muted">{i.purpose}</div>
              </div>
              <Badge tone={i.configured ? "solid" : "muted"}>{i.configured ? "Configured" : `Set ${i.env}`}</Badge>
            </div>
          ))}
          {me.role === "admin" && <InboxWebhooks />}
          <HubspotPanel panel={hubspot} admin={me.role === "admin"} />
          <ClayPanel subroutines={clay} runs={clayRuns} admin={me.role === "admin"} />
          <div className="py-3 text-sm">
            <div className="font-medium">Booking webhooks</div>
            <div className="text-[13px] text-muted">
              Point a Calendly or Cal.com webhook here, signed with BOOKING_WEBHOOK_SECRET. A booking whose attendee email matches a lead marks them booked and stops their sequence.
            </div>
            <div className="mt-1.5 space-y-0.5 font-mono text-[12px]">
              <div>Calendly: {env.appUrl.replace(/\/$/, "")}/api/webhooks/calendly</div>
              <div>Cal.com: {env.appUrl.replace(/\/$/, "")}/api/webhooks/cal-com</div>
            </div>
          </div>
        </div>
      </section>

      <section id="webhooks" className="mt-12 scroll-mt-8">
        <h2 className="display text-[22px]">Webhooks</h2>
        <WebhooksPanel endpoints={(hooks ?? []) as EndpointRow[]} deliveries={(deliveries ?? []) as DeliveryRow[]} isAdmin={me.role === "admin"} />
      </section>

      <section className="mt-12 pb-10">
        <h2 className="display text-[22px]">API keys</h2>
        <ApiKeys keys={apiKeys} base={env.appUrl.replace(/\/$/, "")} />
        <ConnectedApps apps={apps} mcpUrl={`${env.appUrl.replace(/\/$/, "")}/api/mcp`} />
      </section>
    </div>
  );
}
