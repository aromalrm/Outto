/** Reply labels. Kept apart from the prompts so client components can import them cheaply. */
export const SENTIMENTS = ["interested", "neutral", "not_interested", "ooo", "opt_out"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

export const SENTIMENT_LABEL: Record<Sentiment, string> = {
  interested: "Interested",
  neutral: "Neutral",
  not_interested: "Not interested",
  ooo: "Out of office",
  opt_out: "Opt-out",
};
