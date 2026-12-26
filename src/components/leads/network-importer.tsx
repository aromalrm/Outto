"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { importNetworkPage, startNetwork } from "@/lib/services/lead-source-actions";
import { ErrorNote, ImportProgress, runPages, type Progress, type SenderOption } from "./import-progress";

export function NetworkImporter({ senders }: { senders: SenderOption[] }) {
  const [senderId, setSenderId] = useState(senders[0]?.id ?? "");
  const [max, setMax] = useState(500);
  const [name, setName] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listId, setListId] = useState<string>();
  const [state, setState] = useState<Progress | null>(null);
  const stop = useRef(false);
  const sender = senders.find((s) => s.id === senderId);

  async function run() {
    setError(null);
    setRunning(true);
    stop.current = false;
    try {
      const started = await startNetwork({ senderId, max, name: name || `${sender?.name ?? "My"} network` });
      if (started.error || !started.listId) throw new Error(started.error ?? "Couldn't start the import.");
      setListId(started.listId);
      await runPages(() => importNetworkPage(started.listId!), (p) => setState({ ...p, goal: max }), () => stop.current);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="mt-8 space-y-8">
      <section className="space-y-4">
        <p className="text-[13px] text-muted">
          Imports the account&apos;s 1st-degree connections, newest first. They&apos;re already connected, so campaigns can message them
          without an invite.
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <Label htmlFor="net-sender">Account</Label>
            <Select id="net-sender" value={senderId} onChange={(e) => setSenderId(e.target.value)} disabled={running}>
              {senders.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="net-max">Import up to</Label>
            <Select id="net-max" value={max} onChange={(e) => setMax(Number(e.target.value))} disabled={running}>
              {[100, 500, 1000, 2500, 5000].map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()} connections
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="net-name">New list</Label>
            <Input id="net-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${sender?.name ?? "My"} network`} maxLength={80} disabled={running} />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button size="lg" onClick={run} disabled={running || !senderId || !!listId}>
            {running ? "Importing…" : "Import connections"}
          </Button>
          {running && (
            <Button variant="secondary" onClick={() => (stop.current = true)}>
              Stop after this page
            </Button>
          )}
        </div>
      </section>
      {state && <ImportProgress state={state} listId={listId} running={running} />}
      <ErrorNote error={error} />
    </div>
  );
}
