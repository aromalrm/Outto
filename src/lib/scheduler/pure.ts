import { effectiveDaily, mergeLimits, type Action, type Limits } from "@/lib/limits";

/** Task action names differ from limit names only for profile views. */
export const TASK_ACTION: Record<Action, string> = { invite: "invite", message: "message", profile_view: "view_profile", email: "email" };

/** Today's caps per task action for a sender, including warm-up. */
export function capsFor(channel: "linkedin" | "email", limits: Limits | null, warmupStartedAt: string | null, now: Date) {
  const merged = mergeLimits(channel, limits);
  const caps: Record<string, { daily: number; weekly?: number }> = {};
  for (const [action, cap] of Object.entries(merged) as [Action, { daily: number; weekly?: number }][]) {
    if (!cap) continue;
    caps[TASK_ACTION[action]] = { daily: effectiveDaily(action, cap, warmupStartedAt, now), ...(cap.weekly ? { weekly: cap.weekly } : {}) };
  }
  return caps;
}

export function randomGap(min: number, max: number, rand = Math.random) {
  const lo = Math.max(0, Math.min(min, max));
  const hi = Math.max(min, max);
  return Math.round(lo + rand() * (hi - lo));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain-text email to minimal HTML: paragraphs and line breaks, nothing else. */
export function textToHtml(text: string, signature?: string | null) {
  const block = (t: string) =>
    t
      .trim()
      .split(/\n{2,}/)
      .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
      .join("");
  return block(text) + (signature?.trim() ? `<br>${block(signature)}` : "");
}

/** "https://www.linkedin.com/in/janedoe" -> "janedoe" */
export function publicIdFromUrl(url: string | null | undefined) {
  const m = url?.match(/linkedin\.com\/in\/([^/?#]+)/i);
  return m ? decodeURIComponent(m[1]) : null;
}

export function retryDelayMinutes(attempts: number) {
  return [15, 60, 240][Math.min(attempts, 3) - 1] ?? 240;
}

export const MAX_ATTEMPTS = 3;

/** "Intro" -> "Re: Intro"; never stacks "Re: Re:". */
export function replySubject(subject: string) {
  return `Re: ${subject.replace(/^(\s*(re|aw|sv)\s*:\s*)+/i, "").trim()}`;
}
