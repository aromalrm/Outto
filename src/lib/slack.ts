import "server-only";
import { env, slackConfigured } from "@/lib/env";

/** Escapes text for Slack mrkdwn. */
export const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Posts to the team's Slack incoming webhook. A no-op when SLACK_WEBHOOK_URL isn't set. */
export async function postToSlack(text: string, blocks?: unknown[]): Promise<boolean> {
  if (!slackConfigured) return false;
  const res = await fetch(env.slackWebhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, ...(blocks ? { blocks } : {}) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Slack ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return true;
}
