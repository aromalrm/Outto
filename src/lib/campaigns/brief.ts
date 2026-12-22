export const BRIEF_FIELDS = [
  { key: "offer", label: "Offer", hint: "What you sell, in one line.", rows: 2 },
  { key: "icp", label: "Who it's for", hint: "Roles, company size, industry, signals.", rows: 3 },
  { key: "value_prop", label: "Why they should care", hint: "The outcome, with a number if you have one.", rows: 3 },
  { key: "angle", label: "Angle", hint: "Why reach out now: a trigger, a post, a hire, a launch.", rows: 2 },
  { key: "cta", label: "Ask", hint: "The one thing you want them to do.", rows: 2 },
  { key: "tone", label: "Tone", hint: "e.g. plain, warm, no buzzwords, short sentences.", rows: 2 },
] as const;
export type BriefKey = (typeof BRIEF_FIELDS)[number]["key"];
export type Brief = Partial<Record<BriefKey, string>>;
