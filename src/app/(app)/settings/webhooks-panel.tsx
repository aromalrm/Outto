"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { WEBHOOK_EVENTS, type WebhookEvent } from "@/lib/webhooks/events";
import { createWebhook, deleteWebhook, pauseWebhook, resendDelivery, testWebhook, updateWebhook, webhookSecret } from "@/lib/services/webhook-actions";

export type EndpointRow = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  status: "draft" | "active" | "paused";
  status_detail: string | null;
  last_success_at: string | null;
};
export type DeliveryRow = {
  id: string;
  endpoint_id: string;
  event_type: string;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  last_status: number | null;
  last_error: string | null;
  created_at: string;
};

const STATUS: Record<EndpointRow["status"], string> = { draft: "Not enabled", active: "On", paused: "Paused" };
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function EndpointForm({ initial, onDone }: { initial?: EndpointRow; onDone: (secret?: string) => void }) {
  const [url, setUrl] = useState(initial?.url ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [events, setEvents] = useState<Set<string>>(new Set(initial?.events ?? ["reply.received", "invite.accepted"]));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="mt-3 space-y-3 border border-line p-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const input = { url, description, events: [...events] as WebhookEvent[] };
          const r = initial ? await updateWebhook(initial.id, input) : await createWebhook(input);
          if (!r.ok) return setMsg(r.error);
          onDone("secret" in r ? (r.secret as string) : undefined);
        });
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.zapier.com/…" className="min-w-[320px] flex-1" aria-label="Endpoint URL" required />
        <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What it's for (optional)" className="w-[220px]" aria-label="Description" />
      </div>
      <fieldset className="grid grid-cols-2 gap-x-6 gap-y-1 text-[13px] sm:grid-cols-3">
        <legend className="mb-1 text-[12px] text-muted">Events</legend>
        {WEBHOOK_EVENTS.map((ev) => (
          <label key={ev.name} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={events.has(ev.name)}
              onChange={(e) => {
                const next = new Set(events);
                if (e.target.checked) next.add(ev.name);
                else next.delete(ev.name);
                setEvents(next);
              }}
            />
            {ev.label}
          </label>
        ))}
      </fieldset>
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={pending || !url || !events.size}>
          {initial ? "Save" : "Add endpoint"}
        </Button>
        <Button size="sm" type="button" variant="secondary" onClick={() => onDone()}>
          Cancel
        </Button>
        {initial?.status === "active" && initial.url !== url && <span className="text-[12px] text-muted">A new URL needs a test before it gets events again.</span>}
      </div>
      {msg && <p className="text-[13px]">{msg}</p>}
    </form>
  );
}

function Endpoint({ ep, deliveries }: { ep: EndpointRow; deliveries: DeliveryRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [log, setLog] = useState(false);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok?: string) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? (ok ?? null) : (r.error ?? "That didn't work."));
      router.refresh();
    });

  if (editing) return <EndpointForm initial={ep} onDone={() => (setEditing(false), router.refresh())} />;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-mono text-[12px]">{ep.url}</span>
            <Badge tone={ep.status === "active" ? "solid" : ep.status === "paused" ? "outline" : "muted"}>{STATUS[ep.status]}</Badge>
          </div>
          {ep.description && <div className="text-[13px]">{ep.description}</div>}
          <div className="text-[12px] text-muted">
            {ep.events.map((n) => WEBHOOK_EVENTS.find((e) => e.name === n)?.label ?? n).join(" · ")}
          </div>
          {ep.status_detail && <div className="text-[12px]">{ep.status_detail}</div>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant={ep.status === "draft" ? "primary" : "secondary"} disabled={pending} onClick={() => run(() => testWebhook(ep.id), "Test delivered. The endpoint is on.")}>
            {ep.status === "draft" ? "Test and enable" : "Send test"}
          </Button>
          {ep.status !== "draft" && (
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => pauseWebhook(ep.id, ep.status === "active"))}>
              {ep.status === "active" ? "Pause" : "Resume"}
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await webhookSecret(ep.id);
                if (r.ok) setSecret(r.secret);
                else setMsg(r.error);
              })
            }
          >
            Secret
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => confirm("Delete this endpoint and its delivery log?") && run(() => deleteWebhook(ep.id))}>
            Delete
          </Button>
        </div>
      </div>
      {secret && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-muted">Signing secret</span>
          <code className="bg-fill px-1.5 py-0.5 font-mono">{secret}</code>
          <button
            className="link"
            onClick={() =>
              confirm("Replace the secret? The old one stops working at once.") &&
              start(async () => {
                const r = await webhookSecret(ep.id, true);
                if (r.ok) setSecret(r.secret);
              })
            }
          >
            Rotate
          </button>
        </div>
      )}
      {msg && <p className="mt-1 text-[13px]">{msg}</p>}
      <button className="link mt-1 text-[12px]" onClick={() => setLog(!log)}>
        {log ? "Hide deliveries" : `Recent deliveries (${deliveries.length})`}
      </button>
      {log && (
        <table className="mt-2 w-full text-[12px]">
          <tbody>
            {deliveries.length === 0 && (
              <tr>
                <td className="py-1 text-muted">Nothing sent yet.</td>
              </tr>
            )}
            {deliveries.map((d) => (
              <tr key={d.id} className="border-t border-line">
                <td className="py-1 pr-3 text-muted">{time(d.created_at)}</td>
                <td className="py-1 pr-3 font-mono">{d.event_type}</td>
                <td className="py-1 pr-3">
                  {d.status === "delivered" ? `Delivered${d.last_status ? ` · ${d.last_status}` : ""}` : d.status === "failed" ? "Gave up" : d.attempts ? "Retrying" : "Queued"}
                  {d.status !== "delivered" && d.last_error && <span className="text-muted"> · {d.last_error}</span>}
                  {d.attempts > 1 && <span className="text-muted"> · {d.attempts} tries</span>}
                </td>
                <td className="py-1 text-right">
                  {d.status !== "pending" && (
                    <button className="link" disabled={pending} onClick={() => run(() => resendDelivery(d.id), "Queued to send again.")}>
                      Send again
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </li>
  );
}

export function WebhooksPanel({ endpoints, deliveries, isAdmin }: { endpoints: EndpointRow[]; deliveries: DeliveryRow[]; isAdmin: boolean }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  return (
    <div>
      <p className="mt-1 text-sm text-muted">
        Outto POSTs signed JSON to your URL when things happen: Zapier, Make, n8n or your own CRM. An endpoint starts off and is enabled once a test
        delivery succeeds. Failed deliveries retry after 1 minute, 10 minutes, 1 hour and 6 hours.
      </p>
      <p className="mt-1 text-[12px] text-faint">
        Signed like Standard Webhooks: headers <code>webhook-id</code>, <code>webhook-timestamp</code>, <code>webhook-signature</code> (HMAC-SHA256 of id.timestamp.body).
      </p>
      {endpoints.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {endpoints.map((ep) => (isAdmin ? <Endpoint key={ep.id} ep={ep} deliveries={deliveries.filter((d) => d.endpoint_id === ep.id)} /> : (
            <li key={ep.id} className="py-2 font-mono text-[12px]">{ep.url} · {STATUS[ep.status]}</li>
          )))}
        </ul>
      )}
      {created && (
        <p className="mt-3 text-[13px]">
          Added. Signing secret: <code className="bg-fill px-1.5 py-0.5 font-mono text-[12px]">{created}</code> — then press Test and enable.
        </p>
      )}
      {isAdmin &&
        (adding ? (
          <EndpointForm
            onDone={(secret) => {
              setAdding(false);
              if (secret) setCreated(secret);
              router.refresh();
            }}
          />
        ) : (
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => (setAdding(true), setCreated(null))}>
            Add endpoint
          </Button>
        ))}
    </div>
  );
}
