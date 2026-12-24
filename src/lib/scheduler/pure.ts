import { effectiveDaily, mergeLimits, type Action, type Limits } from "@/lib/limits";

/** Task action names (as stored on tasks) for each limit. */
export const TASK_ACTION: Record<Action, string> = {
  invite: "invite",
  message: "message",
  profile_view: "view_profile",
  like: "like_post",
  comment: "comment_post",
  voice: "voice_note",
  inmail: "inmail",
  email: "email",
};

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

type PostLike = {
  social_id?: string;
  share_url?: string;
  parsed_datetime?: string;
  date?: string;
  is_repost?: boolean;
  author?: { is_company?: boolean } | null;
};

const postTime = (p: PostLike) => {
  const t = Date.parse(p.parsed_datetime ?? p.date ?? "");
  return Number.isFinite(t) ? t : null;
};

/**
 * The lead's newest original post (no reposts, no company posts) that is at most `maxAgeDays` old.
 * Posts without a readable date are skipped: liking a years-old post looks automated.
 */
export function latestOwnPost<T extends PostLike>(items: T[], now: Date, maxAgeDays: number): T | null {
  const cutoff = now.getTime() - maxAgeDays * 86_400_000;
  const own = items
    .filter((p) => p.social_id && !p.is_repost && !p.author?.is_company)
    .map((p) => ({ p, t: postTime(p) }))
    .filter((x): x is { p: T; t: number } => x.t !== null && x.t >= cutoff)
    .sort((a, b) => b.t - a.t);
  return own[0]?.p ?? null;
}

/**
 * The post an AI comment was written about: the one whose link matches the post Claude saw.
 * If that post is gone or no longer recent, there is nothing safe to comment on.
 */
export function postForComment<T extends PostLike>(items: T[], draftedAboutUrl: string | null, now: Date, maxAgeDays: number): T | null {
  if (!draftedAboutUrl) return latestOwnPost(items, now, maxAgeDays);
  const norm = (u: string) => u.split("?")[0].replace(/\/$/, "").toLowerCase();
  const match = items.find((p) => p.share_url && p.social_id && norm(p.share_url) === norm(draftedAboutUrl));
  if (!match) return null;
  const t = postTime(match);
  return t !== null && t >= now.getTime() - maxAgeDays * 86_400_000 ? match : null;
}
