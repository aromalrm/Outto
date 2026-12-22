import "server-only";
import { createClient } from "@/lib/supabase/server";

export const PAGE_SIZE = 50;

/** Strip characters that have meaning in PostgREST filter syntax. */
export function safeSearch(q: string | undefined) {
  return (q ?? "").replace(/[,()%*\\]/g, " ").trim().slice(0, 80);
}

export type LeadRow = {
  id: string;
  full_name: string | null;
  title: string | null;
  email: string | null;
  linkedin_url: string | null;
  location: string | null;
  source: string | null;
  created_at: string;
  last_touched_at: string | null;
  company: { name: string | null; domain: string | null } | null;
  suppressed: boolean;
};

export async function listLeads(opts: { q?: string; list?: string; page?: number }) {
  const supabase = await createClient();
  const page = Math.max(1, opts.page ?? 1);
  const from = (page - 1) * PAGE_SIZE;
  const select = opts.list
    ? "id, full_name, title, email, linkedin_url, location, source, created_at, last_touched_at, company:companies(name, domain), lead_list_members!inner(list_id)"
    : "id, full_name, title, email, linkedin_url, location, source, created_at, last_touched_at, company:companies(name, domain)";

  let query = supabase.from("leads").select(select, { count: "exact" });
  if (opts.list) query = query.eq("lead_list_members.list_id", opts.list);
  const q = safeSearch(opts.q);
  if (q) query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,title.ilike.%${q}%,location.ilike.%${q}%`);

  const { data, count, error } = await query.order("created_at", { ascending: false }).range(from, from + PAGE_SIZE - 1);
  if (error) throw error;
  const rows = (data ?? []) as unknown as Omit<LeadRow, "suppressed">[];

  const ids = rows.map((r) => r.id);
  const suppressed = new Set<string>();
  if (ids.length) {
    const { data: s } = await supabase.from("lead_suppression_status").select("lead_id").in("lead_id", ids).eq("suppressed", true);
    s?.forEach((x) => suppressed.add(x.lead_id));
  }
  return {
    rows: rows.map((r) => ({ ...r, suppressed: suppressed.has(r.id) })) as LeadRow[],
    total: count ?? 0,
    page,
    pages: Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE)),
  };
}

export async function listLists() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lead_lists")
    .select("id, name, description, source, created_at, lead_list_members(count)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((l) => ({
    id: l.id as string,
    name: l.name as string,
    description: l.description as string | null,
    source: l.source as { type?: string; url?: string; status?: string } | null,
    count: (l.lead_list_members as unknown as { count: number }[])[0]?.count ?? 0,
  }));
}

export async function totalLeads() {
  const supabase = await createClient();
  const { count } = await supabase.from("leads").select("id", { count: "exact", head: true });
  return count ?? 0;
}

export async function getLead(id: string) {
  const supabase = await createClient();
  const [{ data: lead }, { data: lists }, { data: events }, { data: sup }, { data: enrollments }] = await Promise.all([
    supabase.from("leads").select("*, company:companies(*)").eq("id", id).maybeSingle(),
    supabase.from("lead_list_members").select("added_at, list:lead_lists(id, name)").eq("lead_id", id),
    supabase.from("events").select("id, type, payload, created_at").eq("lead_id", id).order("created_at", { ascending: false }).limit(50),
    supabase.from("lead_suppression_status").select("suppressed").eq("lead_id", id).maybeSingle(),
    supabase.from("enrollments").select("id, status, current_step, campaign:campaigns(id, name)").eq("lead_id", id),
  ]);
  if (!lead) return null;
  return { lead, lists: lists ?? [], events: events ?? [], suppressed: Boolean(sup?.suppressed), enrollments: enrollments ?? [] };
}
