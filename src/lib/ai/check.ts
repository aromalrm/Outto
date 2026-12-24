import { INVITE_NOTE_MAX, type StepType } from "@/lib/campaigns/steps";

/** Problems a reviewer must see. Hard ones block approval in the UI. Kept apart from the prompts so the browser doesn't load them. */
export function checkDraft(type: StepType, body: string, subject: string | null) {
  const issues: string[] = [];
  if (!body.trim()) issues.push("Empty message");
  if (/\{\{|\[(first ?name|company|name)\]/i.test(body)) issues.push("Contains a placeholder");
  if (type === "invite" && body.length > INVITE_NOTE_MAX) issues.push(`Over ${INVITE_NOTE_MAX} characters (${body.length})`);
  if (type === "email" && !subject?.trim()) issues.push("Missing subject");
  return issues;
}
