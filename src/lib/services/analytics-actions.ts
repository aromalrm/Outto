"use server";

import { z } from "zod";
import { requireUser, requireWorkspace } from "@/lib/session";
import { anthropicConfigured, env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { parsePeriod, pct, rate } from "@/lib/analytics/rates";
import { DRAFT_MODEL, DraftGenerationError, structured } from "@/lib/ai/claude";
import { loadAnalytics } from "./analytics";

const Plan = z.object({
  summary: z.string().describe("Two or three sentences on how outreach is going this period, with the numbers that matter."),
  actions: z
    .array(z.object({ title: z.string().describe("What to do, as an instruction"), why: z.string().describe("The number behind it, in one sentence") }))
    .max(5),
});
export type AnalyticsPlan = z.infer<typeof Plan>;

const SYSTEM = `You review LinkedIn and email outreach numbers for a sales team and say what to change first.
Use only the numbers given. Be specific: name the campaign or account and the figure. No generic advice, no hype.
Rates below 30 invites or 30 people contacted are noise: don't draw conclusions from them.
Keeping LinkedIn accounts safe comes before volume: low acceptance and disconnected accounts first.`;

/** Summaries one person can ask for per hour: each one is a Claude call on the organization's key. */
const SUMMARIES_PER_HOUR = 10;

/** A short written plan from this period's numbers; the rule-based list stays on the page either way. */
export async function explainAnalytics(input: { days: number; campaignId?: string }): Promise<{ ok: true; plan: AnalyticsPlan } | { ok: false; error: string }> {
  const me = await requireUser();
  if (!anthropicConfigured) return { ok: false, error: "Set ANTHROPIC_API_KEY to use Claude here." };
  if (!env.supabaseServiceKey) return { ok: false, error: "Set SUPABASE_SECRET_KEY to use Claude here." };
  const admin = createAdminClient();
  const { count } = await admin
    .from("events")
    .select("id", { count: "exact", head: true })
    .eq("type", "analytics.summary")
    .eq("user_id", me.id)
    .gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) >= SUMMARIES_PER_HOUR) return { ok: false, error: `That's ${SUMMARIES_PER_HOUR} summaries this hour. Try again later.` };
  const { current } = await requireWorkspace();
  await admin.from("events").insert({ type: "analytics.summary", user_id: me.id, workspace_id: current.id, payload: { days: input.days } });
  const days = parsePeriod(String(input.days));
  const a = await loadAnalytics(days, input.campaignId && z.uuid().safeParse(input.campaignId).success ? input.campaignId : undefined);
  const f = (x: { contacted: number; invited: number; accepted: number; replied: number; interested: number; booked: number }) =>
    `contacted ${x.contacted}, invites ${x.invited}, accepted ${x.accepted} (${pct(rate(x.accepted, x.invited))}), replied ${x.replied} (${pct(rate(x.replied, x.contacted))}), interested ${x.interested}, meetings ${x.booked}`;
  const lines = [
    `Period: last ${days} days. People first contacted in the period, and how far they got.`,
    `Team: ${f(a.funnel)}`,
    "Campaigns:",
    ...a.campaigns.filter((c) => c.funnel.contacted > 0 || c.status === "active").map((c) => `- ${c.name} [${c.status}]: ${f(c.funnel)}`),
    "Accounts:",
    ...a.senders.map((s) => `- ${s.name} (${s.channel}, ${s.health.label}): ${f(s.funnel)}; failed sends ${s.failed}; drafts waiting ${s.waitingReview}${s.health.notes.length ? `; ${s.health.notes.join(" ")}` : ""}`),
    a.selected && a.steps.length
      ? `Steps of ${a.selected.name}: ${a.steps.map((st) => `${st.step_index + 1}. ${st.type} reached ${st.reached}, stopped ${st.dropped_here}`).join("; ")}`
      : "",
    a.fixes.length ? `Already flagged: ${a.fixes.map((x) => x.title).join("; ")}` : "",
  ].filter(Boolean);
  try {
    const { out } = await structured({ model: DRAFT_MODEL, system: SYSTEM, prompt: lines.join("\n"), schema: Plan, effort: "low", maxTokens: 4000, timeoutMs: 40_000 });
    return { ok: true, plan: out };
  } catch (err) {
    return { ok: false, error: err instanceof DraftGenerationError ? err.message : "Claude couldn't write a summary. Try again." };
  }
}
