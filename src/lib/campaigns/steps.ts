import { z } from "zod";
import { parseTemplate } from "./template";

export const STEP_TYPES = ["view_profile", "invite", "wait_connected", "message", "email", "wait", "branch"] as const;
export type StepType = (typeof STEP_TYPES)[number];

export const STEP_LABEL: Record<StepType, string> = {
  view_profile: "View profile",
  invite: "Connection invite",
  wait_connected: "Wait until connected",
  message: "LinkedIn message",
  email: "Email",
  wait: "Wait",
  branch: "Branch",
};

export const STEP_CHANNEL: Record<StepType, "linkedin" | "email" | null> = {
  view_profile: "linkedin",
  invite: "linkedin",
  wait_connected: "linkedin",
  message: "linkedin",
  email: "email",
  wait: null,
  branch: null,
};

export const INVITE_NOTE_MAX = 300;

const Content = z.object({
  mode: z.enum(["template", "ai"]),
  template: z.string().max(5000).default(""),
  prompt: z.string().max(2000).default(""),
});
export type Content = z.infer<typeof Content>;

const Jump = z.union([z.object({ to: z.literal("next") }), z.object({ to: z.literal("end") }), z.object({ to: z.literal("step"), step_id: z.uuid() })]);
export type Jump = z.infer<typeof Jump>;

export const StepConfig = {
  view_profile: z.object({}),
  invite: z.object({ note: Content.nullable().default(null) }),
  wait_connected: z.object({ timeout_days: z.number().int().min(1).max(60).default(14), on_timeout: Jump.default({ to: "end" }) }),
  message: z.object({ content: Content }),
  email: z.object({ subject: z.string().max(300).default(""), content: Content, new_thread: z.boolean().default(false) }),
  wait: z.object({ days: z.number().int().min(1).max(60).default(3) }),
  branch: z.object({ condition: z.enum(["connected", "has_email", "has_linkedin"]), if_false: Jump.default({ to: "end" }) }),
} satisfies Record<StepType, z.ZodType>;

export type Step = { id: string; type: StepType; config: Record<string, unknown> };

export const CONDITION_LABEL = { connected: "Connected on LinkedIn", has_email: "Has an email", has_linkedin: "Has a LinkedIn profile" } as const;

export function defaultConfig(type: StepType): Record<string, unknown> {
  const defaults: Record<StepType, unknown> = {
    view_profile: {},
    invite: { note: null },
    wait_connected: { timeout_days: 14, on_timeout: { to: "end" } },
    message: { content: { mode: "template", template: "Hi {{first_name|there}},\n\n", prompt: "" } },
    email: { subject: "", content: { mode: "template", template: "Hi {{first_name|there}},\n\n", prompt: "" }, new_thread: false },
    wait: { days: 3 },
    branch: { condition: "connected", if_false: { to: "end" } },
  };
  return defaults[type] as Record<string, unknown>;
}

/** Content a step sends, if any. Invites only have content when a note is set. */
export function stepContent(step: Step): { subject?: string; content: Content } | null {
  if (step.type === "message") return { content: (step.config as { content: Content }).content };
  if (step.type === "email") {
    const c = step.config as { subject: string; content: Content };
    return { subject: c.subject, content: c.content };
  }
  if (step.type === "invite") {
    const note = (step.config as { note: Content | null }).note;
    return note ? { content: note } : null;
  }
  return null;
}

export type Issue = { level: "error" | "warning"; step?: number; message: string };

/** Checks a sequence before launch. Errors block launch; warnings are shown. */
export function validateSequence(steps: Step[], senders: { linkedin: boolean; email: boolean }): Issue[] {
  const issues: Issue[] = [];
  if (!steps.some((s) => ["view_profile", "invite", "message", "email"].includes(s.type))) {
    issues.push({ level: "error", message: "Add at least one step that does something: a view, invite, message or email." });
  }
  const ids = new Map(steps.map((s, i) => [s.id, i]));
  let invited = false;
  let waitedForConnection = false;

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

    const jump = (s.config as { on_timeout?: Jump; if_false?: Jump }).on_timeout ?? (s.config as { if_false?: Jump }).if_false;
    if (jump?.to === "step") {
      const target = ids.get(jump.step_id);
      if (target === undefined) issues.push({ level: "error", step: n, message: "Jumps to a step that no longer exists." });
      else if (target <= i) issues.push({ level: "error", step: n, message: "Can only jump forward." });
    }

    const c = stepContent(s);
    if (c) {
      if (c.content.mode === "template") {
        const text = [c.subject ?? "", c.content.template].join("\n");
        const { unknown } = parseTemplate(text);
        if (unknown.length) issues.push({ level: "error", step: n, message: `Unknown variable: ${unknown.map((u) => `{{${u}}}`).join(", ")}` });
        if (!c.content.template.trim()) issues.push({ level: "error", step: n, message: "Write the message." });
        if (s.type === "invite" && c.content.template.length > INVITE_NOTE_MAX) {
          issues.push({ level: "error", step: n, message: `Invite notes are limited to ${INVITE_NOTE_MAX} characters.` });
        }
      } else if (!c.content.prompt.trim()) {
        issues.push({ level: "error", step: n, message: "Tell the AI what this message should do." });
      }
      if (s.type === "email" && !c.subject?.trim() && !(c.content.mode === "ai")) {
        issues.push({ level: "error", step: n, message: "Add a subject." });
      }
    }

    if (s.type === "invite") invited = true;
    if (s.type === "wait_connected" && !invited) issues.push({ level: "warning", step: n, message: "Waits for a connection without sending an invite first." });
    if (s.type === "wait_connected" || (s.type === "branch" && (s.config as { condition: string }).condition === "connected")) waitedForConnection = true;
    if (s.type === "message" && !waitedForConnection) {
      issues.push({ level: "warning", step: n, message: "LinkedIn messages only reach 1st-degree connections. Others will be skipped." });
    }
  });
  return issues;
}
