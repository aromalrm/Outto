import { z } from "zod";
import { parseTemplate } from "./template";
import { hasInstructions } from "./fill";

export const STEP_TYPES = [
  "view_profile",
  "like_post",
  "comment_post",
  "invite",
  "wait_connected",
  "message",
  "voice_note",
  "inmail",
  "email",
  "wait",
  "branch",
  "add_tag",
] as const;
export type StepType = (typeof STEP_TYPES)[number];

export const STEP_LABEL: Record<StepType, string> = {
  view_profile: "View profile",
  like_post: "Like latest post",
  comment_post: "Comment on latest post",
  invite: "Connection invite",
  wait_connected: "Wait until connected",
  message: "LinkedIn message",
  voice_note: "Voice note",
  inmail: "InMail",
  email: "Email",
  wait: "Wait",
  branch: "Condition",
  add_tag: "Add tag",
};

export const STEP_CHANNEL: Record<StepType, "linkedin" | "email" | null> = {
  view_profile: "linkedin",
  like_post: "linkedin",
  comment_post: "linkedin",
  invite: "linkedin",
  wait_connected: "linkedin",
  message: "linkedin",
  voice_note: "linkedin",
  inmail: "linkedin",
  email: "email",
  wait: null,
  branch: null,
  add_tag: null,
};

/** Steps that send words a person or Claude writes, and so go through drafts and approval. */
export const CONTENT_STEPS = ["invite", "message", "inmail", "comment_post", "email"] as const;
export type ContentStepType = (typeof CONTENT_STEPS)[number];
export const isContentStep = (t: StepType): t is ContentStepType => (CONTENT_STEPS as readonly string[]).includes(t);

/** Steps that wait in Approvals before they go out: written ones, and voice notes the sender records. */
export const DRAFT_STEPS = [...CONTENT_STEPS, "voice_note"] as const;
export type DraftStepType = (typeof DRAFT_STEPS)[number];
export const isDraftStep = (t: StepType): t is DraftStepType => (DRAFT_STEPS as readonly string[]).includes(t);

/** Steps that do something to or for the lead (a sequence needs at least one). */
export const ACTION_STEPS: StepType[] = ["view_profile", "like_post", "comment_post", "invite", "message", "voice_note", "inmail", "email"];

export const INVITE_NOTE_MAX = 300;
export const COMMENT_MAX = 1250;
export const INMAIL_SUBJECT_MAX = 200;
/** LinkedIn caps voice notes at one minute. */
export const VOICE_SECONDS_MAX = 60;

const Content = z.object({
  mode: z.enum(["template", "ai"]),
  template: z.string().max(5000).default(""),
  prompt: z.string().max(2000).default(""),
  /** Plain template sent for review instead when Claude can't write the message or a {{variable}} is blank. */
  fallback: z.string().max(5000).default(""),
});
export type Content = z.infer<typeof Content>;

const Jump = z.union([z.object({ to: z.literal("next") }), z.object({ to: z.literal("end") }), z.object({ to: z.literal("step"), step_id: z.uuid() })]);
export type Jump = z.infer<typeof Jump>;

export const CONDITIONS = ["connected", "has_email", "has_linkedin", "opened_message", "open_profile", "field"] as const;
export type Condition = (typeof CONDITIONS)[number];

export const FIELD_OPS = ["is_set", "not_set", "equals", "contains"] as const;
export type FieldOp = (typeof FIELD_OPS)[number];

const BranchConfig = z.object({
  condition: z.enum(CONDITIONS),
  /** "field" only: a lead column (title, location, company, email) or a custom property key */
  field: z.string().max(80).default(""),
  op: z.enum(FIELD_OPS).default("is_set"),
  value: z.string().max(200).default(""),
  if_true: Jump.default({ to: "next" }),
  if_false: Jump.default({ to: "end" }),
});
export type BranchConfig = z.infer<typeof BranchConfig>;

export const StepConfig = {
  view_profile: z.object({}),
  like_post: z.object({ max_age_days: z.number().int().min(1).max(365).default(90) }),
  comment_post: z.object({ content: Content, max_age_days: z.number().int().min(1).max(365).default(30) }),
  invite: z.object({ note: Content.nullable().default(null) }),
  wait_connected: z.object({ timeout_days: z.number().int().min(1).max(60).default(14), on_timeout: Jump.default({ to: "end" }) }),
  message: z.object({ content: Content }),
  /** The sender records each note themselves; `notes` reminds them what to say (template variables allowed). */
  voice_note: z.object({ notes: z.string().max(1000).default("") }),
  inmail: z.object({ subject: z.string().max(INMAIL_SUBJECT_MAX).default(""), content: Content, open_profile_only: z.boolean().default(true) }),
  email: z.object({ subject: z.string().max(300).default(""), content: Content, new_thread: z.boolean().default(false) }),
  wait: z.object({ days: z.number().int().min(1).max(60).default(3) }),
  branch: BranchConfig,
  add_tag: z.object({ tag: z.string().trim().min(1).max(40) }),
} satisfies Record<StepType, z.ZodType>;

export type Step = { id: string; type: StepType; config: Record<string, unknown> };

export const CONDITION_LABEL: Record<Condition, string> = {
  connected: "Connected on LinkedIn (1st degree)",
  has_email: "Has an email",
  has_linkedin: "Has a LinkedIn profile",
  opened_message: "Opened the last LinkedIn message",
  open_profile: "Has an Open Profile (free InMail)",
  field: "A lead field matches",
};

export const FIELD_OP_LABEL: Record<FieldOp, string> = { is_set: "is filled in", not_set: "is empty", equals: "equals", contains: "contains" };

const aiContent = (prompt: string): Content => ({ mode: "ai", template: "", prompt, fallback: "" });
const hiContent = (): Content => ({ mode: "template", template: "Hi {{first_name|there}},\n\n", prompt: "", fallback: "" });

export function defaultConfig(type: StepType): Record<string, unknown> {
  const defaults: Record<StepType, unknown> = {
    view_profile: {},
    like_post: { max_age_days: 90 },
    comment_post: {
      content: aiContent("A short, specific comment on their latest post: add a point or ask a real question about it. No pitch, no links, no flattery."),
      max_age_days: 30,
    },
    invite: { note: null },
    wait_connected: { timeout_days: 14, on_timeout: { to: "end" } },
    message: { content: hiContent() },
    voice_note: { notes: "Thank {{first_name|them}} for connecting, mention one thing about them, ask one easy question. 20 to 40 seconds." },
    inmail: { subject: "", content: hiContent(), open_profile_only: true },
    email: { subject: "", content: hiContent(), new_thread: false },
    wait: { days: 3 },
    branch: { condition: "connected", field: "", op: "is_set", value: "", if_true: { to: "next" }, if_false: { to: "end" } },
    add_tag: { tag: "" },
  };
  return defaults[type] as Record<string, unknown>;
}

/** Content a step sends, if any. Invites only have content when a note is set. */
export function stepContent(step: Step): { subject?: string; content: Content } | null {
  if (step.type === "voice_note") return { content: { mode: "template", template: (step.config as { notes?: string }).notes ?? "", prompt: "", fallback: "" } };
  if (step.type === "message" || step.type === "comment_post") return { content: (step.config as { content: Content }).content };
  if (step.type === "email" || step.type === "inmail") {
    const c = step.config as { subject: string; content: Content };
    return { subject: c.subject, content: c.content };
  }
  if (step.type === "invite") {
    const note = (step.config as { note: Content | null }).note;
    return note ? { content: note } : null;
  }
  return null;
}

/** Every jump a step can take, for validation and the builder. */
export function stepJumps(step: Step): Jump[] {
  const c = step.config as { on_timeout?: Jump; if_true?: Jump; if_false?: Jump };
  return [c.on_timeout, c.if_true, c.if_false].filter((j): j is Jump => !!j);
}

export type Issue = { level: "error" | "warning"; step?: number; message: string };

/** Checks a sequence before launch. Errors block launch; warnings are shown. */
export function validateSequence(steps: Step[], senders: { linkedin: boolean; email: boolean }): Issue[] {
  const issues: Issue[] = [];
  if (!steps.some((s) => ACTION_STEPS.includes(s.type))) {
    issues.push({ level: "error", message: "Add at least one step that does something: a view, like, comment, invite, message, InMail or email." });
  }
  const ids = new Map(steps.map((s, i) => [s.id, i]));
  let invited = false;
  let waitedForConnection = false;
  let viewedProfile = false;

  steps.forEach((s, i) => {
    const n = i + 1;
    const parsed = StepConfig[s.type].safeParse(s.config);
    if (!parsed.success) {
      issues.push({ level: "error", step: n, message: `${STEP_LABEL[s.type]} isn't set up correctly.` });
      return;
    }
    const ch = STEP_CHANNEL[s.type];
    if (ch === "linkedin" && !senders.linkedin) issues.push({ level: "error", step: n, message: "Needs a LinkedIn sender on this campaign." });
    if (ch === "email" && !senders.email) issues.push({ level: "error", step: n, message: "Needs a mailbox on this campaign." });

    for (const jump of stepJumps(s)) {
      if (jump.to !== "step") continue;
      const target = ids.get(jump.step_id);
      if (target === undefined) issues.push({ level: "error", step: n, message: "Jumps to a step that no longer exists." });
      else if (target <= i) issues.push({ level: "error", step: n, message: "Can only jump forward." });
    }
    if (s.type === "branch") {
      const b = parsed.data as BranchConfig;
      if (b.condition === "field" && !b.field.trim()) issues.push({ level: "error", step: n, message: "Choose the field to check." });
      if (b.condition === "field" && ["equals", "contains"].includes(b.op) && !b.value.trim()) issues.push({ level: "error", step: n, message: "Enter the value to compare with." });
      if (b.condition === "open_profile" && !viewedProfile) {
        issues.push({ level: "warning", step: n, message: "Open Profile is only known after a View profile step. Without one, this takes the \"no\" path." });
      }
      if (b.condition === "opened_message" && !steps.slice(0, i).some((x) => x.type === "message" || x.type === "voice_note" || x.type === "inmail")) {
        issues.push({ level: "warning", step: n, message: "Checks if a message was opened, but no message is sent before it." });
      }
    }
    if (s.type === "add_tag" && !String((s.config as { tag?: string }).tag ?? "").trim()) issues.push({ level: "error", step: n, message: "Name the tag." });

    const c = s.type === "voice_note" ? null : stepContent(s);
    if (s.type === "voice_note") {
      const { unknown } = parseTemplate(String((s.config as { notes?: string }).notes ?? ""));
      if (unknown.length) issues.push({ level: "error", step: n, message: `Unknown variable: ${unknown.map((u) => `{{${u}}}`).join(", ")}` });
    }
    if (c) {
      const fallback = c.content.fallback ?? "";
      if (fallback.trim()) {
        const { unknown } = parseTemplate(fallback);
        if (unknown.length) issues.push({ level: "error", step: n, message: `Unknown variable in the fallback: ${unknown.map((u) => `{{${u}}}`).join(", ")}` });
        if (hasInstructions(fallback)) issues.push({ level: "error", step: n, message: "The fallback is sent as written, so it can't have [instructions]." });
        if (s.type === "invite" && fallback.length > INVITE_NOTE_MAX) issues.push({ level: "error", step: n, message: `The fallback is over ${INVITE_NOTE_MAX} characters.` });
      }
      if (c.content.mode === "template") {
        const text = [c.subject ?? "", c.content.template].join("\n");
        const { unknown } = parseTemplate(text);
        if (unknown.length) issues.push({ level: "error", step: n, message: `Unknown variable: ${unknown.map((u) => `{{${u}}}`).join(", ")}` });
        if (!c.content.template.trim()) issues.push({ level: "error", step: n, message: "Write the message." });
        const filled = hasInstructions(c.content.template);
        if (filled && !fallback.trim()) {
          issues.push({ level: "warning", step: n, message: "Claude fills the [instructions]. Add a fallback so the lead still gets a message if it can't." });
        }
        if (s.type === "invite" && !filled && c.content.template.length > INVITE_NOTE_MAX) {
          issues.push({ level: "error", step: n, message: `Invite notes are limited to ${INVITE_NOTE_MAX} characters.` });
        }
        if (s.type === "comment_post" && c.content.template.length > COMMENT_MAX) {
          issues.push({ level: "error", step: n, message: `Comments are limited to ${COMMENT_MAX} characters.` });
        }
      } else if (!c.content.prompt.trim()) {
        issues.push({ level: "error", step: n, message: "Tell the AI what this message should do." });
      }
      if ((s.type === "email" || s.type === "inmail") && !c.subject?.trim() && !(c.content.mode === "ai")) {
        issues.push({ level: "error", step: n, message: "Add a subject." });
      }
    }

    if (s.type === "view_profile") viewedProfile = true;
    if (s.type === "invite") invited = true;
    if (s.type === "wait_connected" && !invited) issues.push({ level: "warning", step: n, message: "Waits for a connection without sending an invite first." });
    if (s.type === "wait_connected" || (s.type === "branch" && (s.config as { condition: string }).condition === "connected")) waitedForConnection = true;
    if (s.type === "inmail" && (s.config as { open_profile_only?: boolean }).open_profile_only && !viewedProfile) {
      issues.push({ level: "warning", step: n, message: "Open Profile is only known after a View profile step. Without one, this InMail is skipped." });
    }
    if ((s.type === "message" || s.type === "voice_note") && !waitedForConnection) {
      issues.push({ level: "warning", step: n, message: "LinkedIn messages only reach 1st-degree connections. Others will be skipped." });
    }
  });
  return issues;
}
