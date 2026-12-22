import { normalizeDomain, normalizeEmail, normalizeLinkedinUrl } from "./normalize";

export const SUPPRESSION_REASONS = [
  "existing_customer",
  "open_deal",
  "competitor",
  "employee",
  "not_interested",
  "unsubscribed",
  "complained",
  "invalid_recipient",
  "recently_contacted",
  "manual",
] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

export const REASON_LABEL: Record<SuppressionReason, string> = {
  existing_customer: "Existing customer",
  open_deal: "Open deal",
  competitor: "Competitor",
  employee: "Employee",
  not_interested: "Not interested",
  unsubscribed: "Unsubscribed",
  complained: "Complained",
  invalid_recipient: "Invalid recipient",
  recently_contacted: "Recently contacted",
  manual: "Manual",
};

/** Reasons that protect people who asked not to be contacted: only admins may lift them. */
export const PROTECTED_REASONS = new Set<SuppressionReason>(["unsubscribed", "complained", "not_interested", "invalid_recipient", "employee"]);

export type SuppressionTarget = { email: string } | { domain: string } | { linkedin_url: string };

/** Detects what a pasted value is: LinkedIn profile, email, or company domain. */
export function detectTarget(raw: string): SuppressionTarget | null {
  const v = raw.trim();
  if (!v) return null;
  if (/linkedin\.com/i.test(v)) {
    const li = normalizeLinkedinUrl(v);
    return li ? { linkedin_url: li } : null;
  }
  if (v.includes("@") && !v.startsWith("@")) {
    const e = normalizeEmail(v);
    return e ? { email: e } : null;
  }
  const d = normalizeDomain(v.replace(/^@/, ""));
  return d ? { domain: d } : null;
}

export function parseBulk(text: string) {
  const targets: SuppressionTarget[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/[\n,;]+/)) {
    if (!line.trim()) continue;
    const t = detectTarget(line);
    if (!t) {
      invalid.push(line.trim());
      continue;
    }
    const key = JSON.stringify(t);
    if (!seen.has(key)) {
      seen.add(key);
      targets.push(t);
    }
  }
  return { targets, invalid };
}
