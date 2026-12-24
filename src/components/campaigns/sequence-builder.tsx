"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  COMMENT_MAX,
  CONDITION_LABEL,
  FIELD_OPS,
  FIELD_OP_LABEL,
  INMAIL_SUBJECT_MAX,
  INVITE_NOTE_MAX,
  STEP_LABEL,
  STEP_TYPES,
  defaultConfig,
  stepContent,
  validateSequence,
  type BranchConfig,
  type Content,
  type ContentStepType,
  type Jump,
  type Step,
  type StepType,
} from "@/lib/campaigns/steps";
import { VARIABLES, renderTemplate, type TemplateVars } from "@/lib/campaigns/template";
import {
  saveSequence,
  previewLeads,
  previewAiStep,
  listSavedPrompts,
  savePrompt,
  deletePrompt,
  type PreviewLead,
  type SavedPrompt,
} from "@/lib/services/sequence-actions";
import { hasInstructions } from "@/lib/campaigns/fill";
import { cn } from "@/lib/cn";

type Cfg = Record<string, unknown>;

const ADDABLE: readonly StepType[] = STEP_TYPES;

/** Lead columns a "field" condition can check; custom CSV columns work too. */
const FIELD_SUGGESTIONS = ["title", "company", "location", "email", "tags"];

export function SequenceBuilder({
  campaignId,
  initial,
  senders,
  locked,
}: {
  campaignId: string;
  initial: Step[];
  senders: { linkedin: boolean; email: boolean };
  locked: boolean;
}) {
  const [steps, setSteps] = useState<Step[]>(initial);
  const [sel, setSel] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  const issues = useMemo(() => validateSequence(steps, senders), [steps, senders]);
  const current = steps[sel];

  const update = (next: Step[]) => {
    setSteps(next);
    setDirty(true);
    setMsg(null);
  };
  const setConfig = (cfg: Cfg) => update(steps.map((s, i) => (i === sel ? { ...s, config: cfg } : s)));
  const add = (type: StepType) => {
    const at = steps.length ? sel + 1 : 0;
    const next = [...steps.slice(0, at), { id: crypto.randomUUID(), type, config: defaultConfig(type) }, ...steps.slice(at)];
    update(next);
    setSel(at);
  };
  const move = (dir: -1 | 1) => {
    const j = sel + dir;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[sel], next[j]] = [next[j], next[sel]];
    update(next);
    setSel(j);
  };
  const remove = () => {
    update(steps.filter((_, i) => i !== sel));
    setSel(Math.max(0, sel - 1));
  };
  const save = () =>
    startSave(async () => {
      const r = await saveSequence(campaignId, steps);
      setMsg(r.ok ? "Saved." : (r.error ?? "Couldn't save."));
      if (r.ok) setDirty(false);
    });

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div>
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] uppercase text-muted">{steps.length} steps</span>
          <div className="flex items-center gap-3">
            {msg && <span className="text-[13px]">{msg}</span>}
            <Button size="sm" onClick={save} disabled={saving || !dirty}>
              {saving ? "Saving…" : dirty ? "Save sequence" : "Saved"}
            </Button>
          </div>
        </div>
        {locked && (
          <p className="mt-3 border-l-2 border-ink pl-3 text-[13px]">
            This campaign has launched. You can change wording and timings, but not add, remove or reorder steps.
          </p>
        )}

        <ol className="mt-3 space-y-1">
          {steps.map((s, i) => {
            const stepIssues = issues.filter((x) => x.step === i + 1);
            return (
              <li key={s.id}>
                <button
                  onClick={() => setSel(i)}
                  className={cn(
                    "flex w-full items-start gap-3 px-3 py-2.5 text-left text-sm",
                    i === sel ? "bg-ink text-paper" : "bg-fill hover:bg-fill-2",
                  )}
                >
                  <span className="mt-0.5 w-5 font-mono text-[11px] opacity-70">{String(i + 1).padStart(2, "0")}</span>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{STEP_LABEL[s.type]}</span>
                    <span className="block truncate text-[12px] opacity-70">{summary(s, steps)}</span>
                  </span>
                  {stepIssues.some((x) => x.level === "error") && <span className="font-mono text-[11px]">!</span>}
                </button>
              </li>
            );
          })}
        </ol>

        {!locked && (
          <div className="mt-4">
            <div className="font-mono text-[11px] uppercase text-muted">Add a step{steps.length ? ` after ${sel + 1}` : ""}</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {ADDABLE.map((t) => (
                <button key={t} onClick={() => add(t)} className="h-7 bg-fill px-2.5 text-[12px] hover:bg-fill-2">
                  + {STEP_LABEL[t]}
                </button>
              ))}
            </div>
          </div>
        )}

        {issues.length > 0 && (
          <ul className="mt-6 space-y-1 text-[13px]">
            {issues.map((x, i) => (
              <li key={i} className="flex gap-2">
                <Badge tone={x.level === "error" ? "solid" : "outline"}>{x.level === "error" ? "Fix" : "Note"}</Badge>
                <span>
                  {x.step ? `Step ${x.step}: ` : ""}
                  {x.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        {current ? (
          <div className="bg-fill p-5">
            <div className="flex items-center justify-between">
              <h3 className="display text-[22px]">
                <span className="mr-2 font-mono text-[13px] text-muted">{String(sel + 1).padStart(2, "0")}</span>
                {STEP_LABEL[current.type]}
              </h3>
              {!locked && (
                <div className="flex gap-3 text-[13px]">
                  <button className="link" onClick={() => move(-1)} disabled={sel === 0}>
                    Up
                  </button>
                  <button className="link" onClick={() => move(1)} disabled={sel === steps.length - 1}>
                    Down
                  </button>
                  <button className="link" onClick={remove}>
                    Delete
                  </button>
                </div>
              )}
            </div>
            <div className="mt-5">
              <StepEditor key={current.id} step={current} index={sel} steps={steps} onChange={setConfig} campaignId={campaignId} />
            </div>
          </div>
        ) : (
          <div className="bg-fill p-10 text-center text-sm text-muted">Add a first step to start the sequence.</div>
        )}
      </div>
    </div>
  );
}

function summary(s: Step, steps: Step[]): string {
  const c = s.config as Cfg;
  switch (s.type) {
    case "view_profile":
      return "Visit their profile as a warm touch";
    case "like_post":
      return `Their newest post, if under ${c.max_age_days} days old`;
    case "add_tag":
      return c.tag ? `Tag: ${c.tag}` : "No tag yet";
    case "voice_note":
      return "Recorded by the sender, in their own voice";
    case "invite":
      return c.note ? "With a note" : "No note";
    case "wait_connected":
      return `Up to ${c.timeout_days} days, then ${jumpLabel(c.on_timeout as Jump, steps)}`;
    case "wait":
      return `${c.days} day${c.days === 1 ? "" : "s"}`;
    case "branch": {
      const b = c as unknown as BranchConfig;
      return `If ${conditionText(b)}: ${jumpLabel(b.if_true ?? { to: "next" }, steps)}; else ${jumpLabel(b.if_false, steps)}`;
    }
    default: {
      const content = stepContent(s);
      if (!content) return "";
      if (content.content.mode === "ai") return `AI: ${content.content.prompt || "no instructions yet"}`;
      return (s.type === "email" || s.type === "inmail" ? `${(c.subject as string) || "No subject"} · ` : "") + content.content.template.replace(/\s+/g, " ");
    }
  }
}

function conditionText(b: BranchConfig) {
  if (b.condition !== "field") return CONDITION_LABEL[b.condition].toLowerCase();
  const op = FIELD_OP_LABEL[b.op ?? "is_set"];
  return `${b.field || "a field"} ${op}${b.op === "equals" || b.op === "contains" ? ` "${b.value}"` : ""}`;
}

function jumpLabel(j: Jump, steps: Step[]) {
  if (j.to === "next") return "continue";
  if (j.to === "end") return "end";
  const i = steps.findIndex((s) => s.id === j.step_id);
  return i < 0 ? "missing step" : `go to step ${i + 1}`;
}

function StepEditor({
  step,
  index,
  steps,
  onChange,
  campaignId,
}: {
  step: Step;
  index: number;
  steps: Step[];
  onChange: (c: Cfg) => void;
  campaignId: string;
}) {
  const c = step.config as Cfg;
  const set = (patch: Cfg) => onChange({ ...c, ...patch });

  switch (step.type) {
    case "view_profile":
      return (
        <p className="text-sm text-muted">
          Opens their LinkedIn profile, so your name shows up in their &ldquo;who viewed&rdquo; list before you reach out. Also learns whether they have an Open Profile (free InMail).
          Counts against the daily profile-view limit.
        </p>
      );
    case "like_post":
      return (
        <div className="space-y-4">
          <NumberField label="Only if their newest post is under (days old)" value={c.max_age_days as number} min={1} max={365} onChange={(n) => set({ max_age_days: n })} />
          <p className="text-[13px] text-muted">Likes their newest post of their own (not a repost). If they haven&apos;t posted recently, the step is skipped. Counts against the daily like limit.</p>
        </div>
      );
    case "comment_post":
      return (
        <div className="space-y-4">
          <NumberField label="Only if their newest post is under (days old)" value={c.max_age_days as number} min={1} max={365} onChange={(n) => set({ max_age_days: n })} />
          <ContentEditor value={c.content as Content} onChange={(v) => set({ content: v })} max={COMMENT_MAX} campaignId={campaignId} kind="comment_post" position={[index + 1, steps.length]} />
          <p className="text-[13px] text-muted">
            Public, under their newest post. An AI comment is only posted on the post Claude read; if they posted something newer meanwhile, the step is skipped. Every comment waits for
            approval.
          </p>
        </div>
      );
    case "inmail":
      return (
        <div className="space-y-4">
          <div>
            <Label htmlFor="isubject">Subject</Label>
            <Input
              id="isubject"
              value={(c.subject as string) ?? ""}
              maxLength={INMAIL_SUBJECT_MAX}
              onChange={(e) => set({ subject: e.target.value })}
              className="bg-paper"
              placeholder={(c.content as Content)?.mode === "ai" ? "Leave empty to let Claude write it" : "Quick question, {{first_name|there}}"}
            />
          </div>
          <ContentEditor value={c.content as Content} onChange={(v) => set({ content: v })} campaignId={campaignId} subject={c.subject as string} kind="inmail" position={[index + 1, steps.length]} />
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 accent-ink" checked={!!c.open_profile_only} onChange={(e) => set({ open_profile_only: e.target.checked })} />
            <span>
              Only send to Open Profiles (free, no InMail credits). Others skip this step. Needs a View profile step earlier. Turn off to use paid InMail credits from a Premium or Sales
              Navigator account.
            </span>
          </label>
        </div>
      );
    case "voice_note":
      return (
        <div className="space-y-2">
          <Label htmlFor="vnotes">What to say (for the sender)</Label>
          <textarea
            id="vnotes"
            value={(c.notes as string) ?? ""}
            maxLength={1000}
            rows={4}
            onChange={(e) => set({ notes: e.target.value })}
            className="w-full resize-y bg-paper p-3 text-sm leading-relaxed outline-none"
            placeholder="Thank {{first_name|them}} for connecting, mention their post, ask one easy question."
          />
          <p className="text-[13px] text-muted">
            The sender records each voice note themselves, in their own voice, from Approvals (up to a minute). These notes are only a reminder for them and are never sent.
            Only reaches 1st-degree connections.
          </p>
        </div>
      );
    case "add_tag":
      return (
        <div className="space-y-2">
          <Label htmlFor="tag">Tag</Label>
          <Input id="tag" value={(c.tag as string) ?? ""} maxLength={40} onChange={(e) => set({ tag: e.target.value })} className="bg-paper" placeholder="e.g. warm, viewed-pricing" />
          <p className="text-[13px] text-muted">Adds the tag to the lead when they reach this step. Filter leads by it, or check it later with a condition.</p>
        </div>
      );
    case "invite": {
      const note = c.note as Content | null;
      return (
        <div className="space-y-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-ink"
              checked={!!note}
              onChange={(e) => set({ note: e.target.checked ? { mode: "template", template: "Hi {{first_name|there}}, ", prompt: "", fallback: "" } : null })}
            />
            Add a note
          </label>
          {note ? (
            <ContentEditor value={note} onChange={(v) => set({ note: v })} max={INVITE_NOTE_MAX} campaignId={campaignId} kind="invite" position={[index + 1, steps.length]} />
          ) : (
            <p className="text-sm text-muted">Invites without a note are accepted about as often and need no approval.</p>
          )}
        </div>
      );
    }
    case "wait_connected":
      return (
        <div className="grid grid-cols-2 gap-4">
          <NumberField label="Give up after (days)" value={c.timeout_days as number} min={1} max={60} onChange={(n) => set({ timeout_days: n })} />
          <JumpField label="If they don't accept" value={c.on_timeout as Jump} index={index} steps={steps} onChange={(j) => set({ on_timeout: j })} />
          <p className="col-span-2 text-[13px] text-muted">Moves on as soon as they accept. Outto checks for new connections every hour.</p>
        </div>
      );
    case "wait":
      return <NumberField label="Wait (days)" value={c.days as number} min={1} max={60} onChange={(n) => set({ days: n })} />;
    case "branch": {
      const b = c as unknown as Partial<BranchConfig>;
      return (
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Label htmlFor="cond">If</Label>
            <Select id="cond" value={b.condition} className="bg-paper" onChange={(e) => set({ condition: e.target.value })}>
              {Object.entries(CONDITION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </div>
          {b.condition === "field" && (
            <div className="col-span-2 grid grid-cols-3 gap-2">
              <div>
                <Label htmlFor="field">Field</Label>
                <Input id="field" list="lead-fields" value={b.field ?? ""} maxLength={80} onChange={(e) => set({ field: e.target.value })} className="bg-paper" placeholder="title" />
                <datalist id="lead-fields">
                  {FIELD_SUGGESTIONS.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </div>
              <div>
                <Label htmlFor="op">Check</Label>
                <Select id="op" value={b.op ?? "is_set"} className="bg-paper" onChange={(e) => set({ op: e.target.value })}>
                  {FIELD_OPS.map((o) => (
                    <option key={o} value={o}>
                      {FIELD_OP_LABEL[o]}
                    </option>
                  ))}
                </Select>
              </div>
              {(b.op === "equals" || b.op === "contains") && (
                <div>
                  <Label htmlFor="val">Value</Label>
                  <Input id="val" value={b.value ?? ""} maxLength={200} onChange={(e) => set({ value: e.target.value })} className="bg-paper" />
                </div>
              )}
            </div>
          )}
          <JumpField label="If yes" value={b.if_true ?? { to: "next" }} index={index} steps={steps} onChange={(j) => set({ if_true: j })} />
          <JumpField label="If no" value={b.if_false ?? { to: "end" }} index={index} steps={steps} onChange={(j) => set({ if_false: j })} />
          {b.condition === "opened_message" && <p className="col-span-2 text-[13px] text-muted">Uses LinkedIn&apos;s read receipt on the last message you sent them. If they turned receipts off, this is &ldquo;no&rdquo;.</p>}
          {b.condition === "open_profile" && <p className="col-span-2 text-[13px] text-muted">Known after a View profile step. Open Profiles can get InMail for free.</p>}
        </div>
      );
    }
    case "message":
      return <ContentEditor value={c.content as Content} onChange={(v) => set({ content: v })} campaignId={campaignId} kind="message" position={[index + 1, steps.length]} />;
    case "email":
      return (
        <div className="space-y-4">
          <div>
            <Label htmlFor="subject">Subject</Label>
            <Input id="subject" value={(c.subject as string) ?? ""} maxLength={300} onChange={(e) => set({ subject: e.target.value })} className="bg-paper" placeholder={(c.content as Content)?.mode === "ai" ? "Leave empty to let Claude write it" : "Quick question, {{first_name|there}}"} />
            {!c.new_thread && index > 0 && <p className="mt-1 text-[12px] text-muted">If an earlier email went out, this one replies in its thread and uses &ldquo;Re:&rdquo; its subject instead.</p>}
          </div>
          <ContentEditor value={c.content as Content} onChange={(v) => set({ content: v })} campaignId={campaignId} subject={c.subject as string} kind="email" position={[index + 1, steps.length]} />
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" className="accent-ink" checked={!!c.new_thread} onChange={(e) => set({ new_thread: e.target.checked })} />
            Start a new thread (otherwise replies in the thread of the previous email)
          </label>
        </div>
      );
  }
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div>
      <Label>{label}</Label>
      <Input
        type="number"
        value={value}
        min={min}
        max={max}
        className="bg-paper"
        onChange={(e) => onChange(Math.max(min, Math.min(max, Math.round(Number(e.target.value) || min))))}
      />
    </div>
  );
}

function JumpField({ label, value, index, steps, onChange }: { label: string; value: Jump; index: number; steps: Step[]; onChange: (j: Jump) => void }) {
  const v = value.to === "step" ? value.step_id : value.to;
  return (
    <div>
      <Label>{label}</Label>
      <Select
        value={v}
        className="bg-paper"
        onChange={(e) => {
          const x = e.target.value;
          onChange(x === "next" || x === "end" ? { to: x } : { to: "step", step_id: x });
        }}
      >
        <option value="next">Continue to the next step</option>
        <option value="end">End the sequence</option>
        {steps.slice(index + 2).map((s, k) => (
          <option key={s.id} value={s.id}>
            Jump to step {index + 3 + k}: {STEP_LABEL[s.type]}
          </option>
        ))}
      </Select>
    </div>
  );
}

function ContentEditor({
  value,
  onChange,
  max,
  campaignId,
  subject,
  kind,
  position,
}: {
  value: Content;
  onChange: (v: Content) => void;
  max?: number;
  campaignId: string;
  subject?: string;
  kind: ContentStepType;
  position: [number, number];
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const filling = value.mode === "template" && hasInstructions(value.template);
  const insert = (name: string) => {
    const el = ref.current;
    const tag = `{{${name}}}`;
    if (!el) return onChange({ ...value, template: value.template + tag });
    const { selectionStart: a, selectionEnd: b } = el;
    const next = value.template.slice(0, a) + tag + value.template.slice(b);
    onChange({ ...value, template: next });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + tag.length, a + tag.length);
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-1 text-[13px]">
        {(["template", "ai"] as const).map((m) => (
          <button
            key={m}
            onClick={() => onChange({ ...value, mode: m })}
            className={cn("h-7 px-3", value.mode === m ? "bg-ink text-paper" : "bg-paper hover:bg-fill-2")}
          >
            {m === "template" ? "Template" : "Written by AI"}
          </button>
        ))}
      </div>
      {value.mode === "template" ? (
        <>
          <textarea
            ref={ref}
            value={value.template}
            onChange={(e) => onChange({ ...value, template: e.target.value })}
            rows={8}
            className="w-full resize-y bg-paper p-3 text-sm outline-none focus:bg-fill-2"
          />
          <div className="flex flex-wrap items-center gap-1">
            {Object.entries(VARIABLES).map(([k, v]) => (
              <button key={k} title={v} onClick={() => insert(k)} className="h-6 bg-paper px-2 font-mono text-[11px] hover:bg-fill-2">
                {k}
              </button>
            ))}
            {max && (
              <span className={cn("ml-auto font-mono text-[11px]", value.template.length > max ? "text-ink" : "text-muted")}>
                {value.template.length} / {max}
              </span>
            )}
          </div>
          <p className="text-[12px] text-muted">
            Add a fallback for anything that might be blank: <span className="font-mono">{"{{first_name|there}}"}</span>. Put an instruction in square brackets
            and Claude writes just that part for each lead: <span className="font-mono">[one line about their latest post]</span>.
          </p>
        </>
      ) : (
        <>
          <textarea
            value={value.prompt}
            onChange={(e) => onChange({ ...value, prompt: e.target.value })}
            rows={5}
            placeholder="e.g. Reference something specific from their recent posts, connect it to the brief's angle, ask for a 15-minute call. Under 80 words."
            className="w-full resize-y bg-paper p-3 text-sm outline-none placeholder:text-faint focus:bg-fill-2"
          />
          <PromptLibrary prompt={value.prompt} kind={kind} onPick={(prompt) => onChange({ ...value, prompt })} />
          <p className="text-[12px] text-muted">
            Claude drafts each message from the brief, their profile, recent posts and company. Every draft waits for approval.
          </p>
        </>
      )}
      {(value.mode === "ai" || filling) && (
        <div className="space-y-1">
          <Label>Fallback copy</Label>
          <textarea
            value={value.fallback ?? ""}
            onChange={(e) => onChange({ ...value, fallback: e.target.value })}
            rows={3}
            placeholder={"Hi {{first_name|there}}, ..."}
            className="w-full resize-y bg-paper p-3 text-sm outline-none placeholder:text-faint focus:bg-fill-2"
          />
          <p className="text-[12px] text-muted">
            Sent for review instead if Claude can&apos;t write this message, or a {"{{variable}}"} is blank for a lead. Leave empty to hold the lead until you retry.
          </p>
        </div>
      )}
      {value.mode === "template" && !filling ? (
        <Preview template={value.template} subject={subject} campaignId={campaignId} />
      ) : (
        <AiPreview
          instructions={value.mode === "ai" ? value.prompt : ""}
          template={filling ? value.template : undefined}
          campaignId={campaignId}
          kind={kind}
          position={position}
          subject={subject}
        />
      )}
    </div>
  );
}

type AiResult = Awaited<ReturnType<typeof previewAiStep>>;

/** How many leads one "Write samples" click covers. */
const SAMPLE_LEADS = 3;

/**
 * Writes samples with Claude for a few real leads side by side, so the prompt can be judged on more than one person.
 * Uses stored profile and posts; nothing is saved or sent.
 */
function AiPreview({
  instructions,
  template,
  campaignId,
  kind,
  position,
  subject,
}: {
  instructions: string;
  template?: string;
  campaignId: string;
  kind: ContentStepType;
  position: [number, number];
  subject?: string;
}) {
  const [q, setQ] = useState("");
  const [leads, setLeads] = useState<PreviewLead[]>([]);
  const [pick, setPick] = useState("");
  const [results, setResults] = useState<{ lead: PreviewLead; result: AiResult }[]>([]);
  const [, startSearch] = useTransition();
  const [writing, startWrite] = useTransition();

  useEffect(() => {
    const t = setTimeout(
      () =>
        startSearch(async () => {
          try {
            setLeads(await previewLeads(q, campaignId));
          } catch {
            setLeads([]);
          }
        }),
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [q, campaignId]);

  // the chosen lead first, then the next few in the list
  const first = leads.find((l) => l.id === pick) ?? leads[0];
  const batch = first ? [first, ...leads.filter((l) => l.id !== first.id)].slice(0, SAMPLE_LEADS) : [];
  const write = () =>
    batch.length &&
    startWrite(async () => {
      const out = await Promise.all(
        batch.map(async (lead) => {
          try {
            const result = await previewAiStep({
              campaignId,
              leadId: lead.id,
              stepType: kind,
              instructions,
              template,
              stepNumber: position[0],
              stepCount: position[1],
              subject,
            });
            return { lead, result };
          } catch {
            return { lead, result: { ok: false as const, error: "Couldn't reach the server. Try again." } };
          }
        }),
      );
      setResults(out);
    });

  return (
    <div className="border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] uppercase text-muted">Samples starting with</span>
        <Select value={first?.id ?? ""} onChange={(e) => setPick(e.target.value)} className="h-7 max-w-[260px] bg-paper text-[12px]" aria-label="Preview lead">
          {!leads.length && <option value="">Add leads to preview</option>}
          {leads.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </Select>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a lead" className="h-7 max-w-[160px] bg-paper text-[12px]" />
        <Button size="sm" variant="secondary" onClick={write} disabled={!batch.length || writing}>
          {writing ? "Writing…" : results.length ? "Write again" : `Write ${batch.length > 1 ? `${batch.length} samples` : "a sample"}`}
        </Button>
      </div>
      <div className="mt-3 space-y-3">
        {results.map(({ lead, result }) => (
          <div key={lead.id}>
            <div className="mb-1 font-mono text-[11px] uppercase text-muted">{lead.label}</div>
            {!result.ok ? (
              <p className="border-l-2 border-ink pl-3 text-[12px]">{result.error}</p>
            ) : (
              <>
                <div className="bg-paper p-4 text-sm">
                  {result.subject && <div className="mb-2 border-b border-line pb-2 font-medium">{result.subject}</div>}
                  <div className="whitespace-pre-wrap">{result.body}</div>
                </div>
                <p className="mt-1 text-[12px] text-muted">
                  Why: {result.rationale}
                  {!result.hasProfile && " No stored profile for this lead yet; live drafts fetch it first."}
                  {result.issues.length > 0 && <span className="text-ink"> {result.issues.join(". ")}.</span>}
                </p>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The team's saved prompts: load one into this step, or save this step's prompt for reuse. */
function PromptLibrary({ prompt, kind, onPick }: { prompt: string; kind: ContentStepType; onPick: (prompt: string) => void }) {
  const [prompts, setPrompts] = useState<SavedPrompt[] | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const load = () =>
    start(async () => {
      try {
        setPrompts(await listSavedPrompts(kind));
      } catch {
        setNote("Couldn't load saved prompts.");
      }
    });
  const save = () =>
    start(async () => {
      const r = await savePrompt({ name, prompt, stepType: kind }).catch(() => ({ ok: false as const, error: "Couldn't reach the server." }));
      if (!r.ok) return setNote(r.error);
      setNaming(false);
      setName("");
      setNote("Saved to the prompt library.");
      setPrompts(await listSavedPrompts(kind).catch(() => prompts));
    });
  const remove = (id: string) =>
    start(async () => {
      const r = await deletePrompt({ id }).catch(() => ({ ok: false, error: "Couldn't reach the server." }));
      if (!r.ok) return setNote(r.error ?? "Couldn't delete it.");
      setPrompts((p) => p?.filter((x) => x.id !== id) ?? null);
    });

  return (
    <div className="space-y-2 text-[12px]">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => (prompts ? setPrompts(null) : load())} disabled={busy && !prompts}>
          {prompts ? "Hide saved prompts" : "Use a saved prompt"}
        </Button>
        {!naming ? (
          <Button size="sm" variant="secondary" onClick={() => setNaming(true)} disabled={!prompt.trim()}>
            Save this prompt
          </Button>
        ) : (
          <>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name it" maxLength={80} className="h-7 max-w-[200px] bg-paper text-[12px]" />
            <Button size="sm" onClick={save} disabled={busy || !name.trim()}>
              Save
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setNaming(false)}>
              Cancel
            </Button>
          </>
        )}
        {note && <span className="text-muted">{note}</span>}
      </div>
      {prompts && (
        <div className="space-y-1">
          {!prompts.length && <p className="text-muted">No saved prompts yet. Write one and save it to reuse it in other steps and campaigns.</p>}
          {prompts.map((p) => (
            <div key={p.id} className="flex items-start gap-2 bg-paper p-2">
              <button className="flex-1 text-left hover:underline" onClick={() => onPick(p.prompt)} title={p.prompt}>
                <span className="font-medium">{p.name}</span>
                {p.step_type && p.step_type !== kind && <span className="text-muted"> · {STEP_LABEL[p.step_type as StepType] ?? p.step_type}</span>}
                <span className="block truncate text-muted">{p.prompt}</span>
              </button>
              {p.mine && (
                <button className="text-muted hover:text-ink" onClick={() => remove(p.id)} aria-label={`Delete ${p.name}`}>
                  Delete
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const SAMPLE: TemplateVars = {
  first_name: "Jane",
  last_name: "Doe",
  full_name: "Jane Doe",
  title: "Head of Growth",
  company: "Acme",
  location: "London",
  sender_first_name: "Alex",
  sender_name: "Alex Kim",
};

function Preview({ template, subject, campaignId }: { template: string; subject?: string; campaignId: string }) {
  const [q, setQ] = useState("");
  const [leads, setLeads] = useState<PreviewLead[]>([]);
  const [pick, setPick] = useState<string>("");
  const [, start] = useTransition();

  useEffect(() => {
    const t = setTimeout(
      () =>
        start(async () => {
          try {
            setLeads(await previewLeads(q, campaignId));
          } catch {
            setLeads([]); // preview is a convenience; never break the editor
          }
        }),
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [q, campaignId]);

  const lead = leads.find((l) => l.id === pick) ?? leads[0];
  const vars: TemplateVars = lead?.vars ?? SAMPLE;
  const body = renderTemplate(template, vars);
  const subj = subject !== undefined ? renderTemplate(subject, vars) : null;
  const missing = [...new Set([...body.missing, ...(subj?.missing ?? [])])];

  return (
    <div className="border-t border-line pt-4">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[11px] uppercase text-muted">Preview for</span>
        <Select value={lead?.id ?? ""} onChange={(e) => setPick(e.target.value)} className="h-7 max-w-[260px] bg-paper text-[12px]" aria-label="Preview lead">
          {!leads.length && <option value="">Sample lead (no leads yet)</option>}
          {leads.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </Select>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a lead" className="h-7 max-w-[160px] bg-paper text-[12px]" />
      </div>
      <div className="mt-3 bg-paper p-4 text-sm">
        {subj && <div className="mb-2 border-b border-line pb-2 font-medium">{subj.text || <span className="text-faint">No subject</span>}</div>}
        <div className="whitespace-pre-wrap">{body.text || <span className="text-faint">Nothing to show yet.</span>}</div>
      </div>
      {lead && missing.length > 0 && (
        <p className="mt-2 text-[12px]">
          Missing for this lead: {missing.map((m) => `{{${m}}}`).join(", ")}. Add a fallback, or leads without it will be skipped.
        </p>
      )}
    </div>
  );
}

