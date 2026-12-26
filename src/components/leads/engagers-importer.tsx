"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { parsePostUrl } from "@/lib/leads/engagers";
import { importEngagersPage, startEngagers } from "@/lib/services/lead-source-actions";
import { ErrorNote, ImportProgress, runPages, type Progress, type SenderOption } from "./import-progress";

export function EngagersImporter({ senders }: { senders: SenderOption[] }) {
  const [senderId, setSenderId] = useState(senders[0]?.id ?? "");
  const [url, setUrl] = useState("");
  const [reactions, setReactions] = useState(true);
  const [comments, setComments] = useState(true);
  const [follow, setFollow] = useState(true);
  const [name, setName] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listId, setListId] = useState<string>();
  const [state, setState] = useState<Progress | null>(null);
  const stop = useRef(false);
  const valid = !!parsePostUrl(url);

  async function run() {
    setError(null);
    setRunning(true);
    stop.current = false;
    try {
      const started = await startEngagers({ senderId, url, reactions, comments, follow, name: name || "Post engagers" });
      if (started.error || !started.listId) throw new Error(started.error ?? "Couldn't start the import.");
      setListId(started.listId);
      const goal = (reactions ? (started.counts?.reactions ?? 0) : 0) + (comments ? (started.counts?.comments ?? 0) : 0) || null;
      await runPages(() => importEngagersPage(started.listId!), (p) => setState({ ...p, goal }), () => stop.current);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="mt-8 space-y-8">
      <section className="space-y-4">
        <div>
          <Label htmlFor="post-url">Post link</Label>
          <Input
            id="post-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.linkedin.com/posts/…-activity-7332661864792854528-…"
            className="font-mono text-[12px]"
            disabled={running}
          />
          <div className="mt-1.5 h-5 text-[12px]">{url && !valid && <span>Use “Copy link to post” on the post and paste that link.</span>}</div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="eng-sender">Pull as</Label>
            <Select id="eng-sender" value={senderId} onChange={(e) => setSenderId(e.target.value)} disabled={running}>
              {senders.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="eng-name">New list</Label>
            <Input id="eng-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Post engagers" maxLength={80} disabled={running} />
          </div>
        </div>
        <fieldset className="space-y-2 text-[13px]">
          <legend className="mb-1 text-[13px] font-medium">Who to import</legend>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-ink" checked={reactions} onChange={(e) => setReactions(e.target.checked)} disabled={running} />
            People who reacted
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-ink" checked={comments} onChange={(e) => setComments(e.target.checked)} disabled={running} />
            People who commented (their comment is kept on the lead for personalisation)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-ink" checked={follow} onChange={(e) => setFollow(e.target.checked)} disabled={running} />
            Keep importing new reactions and comments every hour for 30 days
          </label>
        </fieldset>
        <p className="text-[12px] text-muted">Companies are left out. Pages count against the account&apos;s daily allowance.</p>
        <div className="flex items-center gap-3">
          <Button size="lg" onClick={run} disabled={running || !valid || !senderId || (!reactions && !comments) || !!listId}>
            {running ? "Importing…" : "Import engagers"}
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
