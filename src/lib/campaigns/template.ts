/** {{variable}} templates with optional fallbacks: "Hi {{first_name|there}}". */

export const VARIABLES = {
  first_name: "Lead's first name",
  last_name: "Lead's last name",
  full_name: "Lead's full name",
  title: "Lead's job title",
  company: "Lead's company",
  location: "Lead's location",
  sender_first_name: "Your first name",
  sender_name: "Your full name",
} as const;
export type Variable = keyof typeof VARIABLES;

const TAG = /\{\{\s*([a-z_]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g;

export type TemplateVars = Partial<Record<Variable, string | null | undefined>>;

/** Variables used in a template, and any that aren't known. */
export function parseTemplate(template: string) {
  const used = new Set<string>();
  const unknown = new Set<string>();
  const withoutFallback = new Set<string>();
  for (const m of template.matchAll(TAG)) {
    used.add(m[1]);
    if (!(m[1] in VARIABLES)) unknown.add(m[1]);
    if (m[2] === undefined) withoutFallback.add(m[1]);
  }
  return { used: [...used], unknown: [...unknown], withoutFallback: [...withoutFallback] };
}

/** Renders a template. `missing` lists variables with no value and no fallback. */
export function renderTemplate(template: string, vars: TemplateVars) {
  const missing = new Set<string>();
  const text = template.replace(TAG, (_, name: string, fallback?: string) => {
    const v = vars[name as Variable];
    const value = typeof v === "string" ? v.trim() : "";
    if (value) return value;
    if (fallback !== undefined) return fallback;
    missing.add(name);
    return "";
  });
  return { text: text.replace(/[ \t]+\n/g, "\n").trim(), missing: [...missing] };
}

export function leadVars(
  lead: { first_name?: string | null; last_name?: string | null; full_name?: string | null; title?: string | null; location?: string | null; company?: { name?: string | null } | null },
  sender?: { full_name?: string | null } | null,
): TemplateVars {
  const senderName = sender?.full_name?.trim() || null;
  return {
    first_name: lead.first_name ?? lead.full_name?.split(/\s+/)[0] ?? null,
    last_name: lead.last_name,
    full_name: lead.full_name,
    title: lead.title,
    company: lead.company?.name,
    location: lead.location,
    sender_first_name: senderName?.split(/\s+/)[0] ?? null,
    sender_name: senderName,
  };
}
