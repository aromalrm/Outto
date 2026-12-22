import { Badge } from "@/components/ui/badge";
import { SENTIMENT_LABEL, type Sentiment } from "@/lib/ai/sentiment";

export function SentimentBadge({ sentiment }: { sentiment: Sentiment }) {
  const tone = sentiment === "interested" ? "solid" : sentiment === "neutral" ? "outline" : "muted";
  return <Badge tone={tone}>{SENTIMENT_LABEL[sentiment]}</Badge>;
}

/** "3m", "2h", "4d", or a date. `now` comes from the loader so render stays pure. */
export function relativeTime(iso: string | null, now: number) {
  if (!iso) return "";
  const diff = Math.max(0, now - new Date(iso).getTime());
  const m = Math.round(diff / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toISOString().slice(0, 10);
}
