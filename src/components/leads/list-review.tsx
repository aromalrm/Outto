import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { reviewAction } from "@/lib/services/lead-review-form";

type Row = {
  lead_id: string;
  other_lists: string[];
  other_campaigns: string[];
  lead: { full_name: string | null; title: string | null } | null;
};

/**
 * People an import found who are already in another list or campaign. They stay out of this
 * list until someone adds them, so nobody gets contacted twice by accident.
 */
export async function ListReview({ listId }: { listId: string }) {
  const supabase = await createClient();
  const { data, count } = await supabase
    .from("lead_list_reviews")
    .select("lead_id, other_lists, other_campaigns, lead:leads(full_name, title)", { count: "exact" })
    .eq("list_id", listId)
    .order("created_at")
    .limit(50);
  const rows = (data ?? []) as unknown as Row[];
  if (!count) return null;

  return (
    <section className="mt-4 border border-line p-4" aria-labelledby="review-h">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="review-h" className="text-[14px] font-medium">
          {count.toLocaleString()} {count === 1 ? "person is" : "people are"} already in another list or campaign
        </h2>
        <div className="flex gap-4 text-[13px]">
          <form action={reviewAction}>
            <input type="hidden" name="list" value={listId} />
            <input type="hidden" name="add" value="1" />
            <button className="link">Add all to this list</button>
          </form>
          <form action={reviewAction}>
            <input type="hidden" name="list" value={listId} />
            <input type="hidden" name="add" value="0" />
            <button className="link text-muted">Leave all out</button>
          </form>
        </div>
      </div>
      <p className="mt-1 text-[12px] text-muted">They join this list only if you add them, so nobody is contacted twice by accident.</p>
      <ul className="mt-3 divide-y divide-line border-y border-line text-[13px]">
        {rows.map((r) => (
          <li key={r.lead_id} className="flex items-center justify-between gap-4 py-2">
            <div className="min-w-0">
              <Link href={`/leads/${r.lead_id}`} className="font-medium hover:underline">
                {r.lead?.full_name ?? "LinkedIn member"}
              </Link>
              {r.lead?.title && <span className="ml-2 text-muted">{r.lead.title}</span>}
              <div className="truncate text-[12px] text-muted">
                {[
                  r.other_campaigns.length ? `In campaign${r.other_campaigns.length > 1 ? "s" : ""}: ${r.other_campaigns.join(", ")}` : null,
                  r.other_lists.length ? `In list${r.other_lists.length > 1 ? "s" : ""}: ${r.other_lists.join(", ")}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
            <div className="flex shrink-0 gap-3">
              <form action={reviewAction}>
                <input type="hidden" name="list" value={listId} />
                <input type="hidden" name="lead" value={r.lead_id} />
                <input type="hidden" name="add" value="1" />
                <button className="link">Add</button>
              </form>
              <form action={reviewAction}>
                <input type="hidden" name="list" value={listId} />
                <input type="hidden" name="lead" value={r.lead_id} />
                <input type="hidden" name="add" value="0" />
                <button className="link text-muted">Leave out</button>
              </form>
            </div>
          </li>
        ))}
      </ul>
      {count > rows.length && <p className="mt-2 text-[12px] text-muted">Showing the first {rows.length}. “Add all” and “Leave all out” cover everyone.</p>}
    </section>
  );
}
