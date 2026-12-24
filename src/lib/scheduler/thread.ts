import "server-only";
import type { createAdminClient } from "@/lib/supabase/server";

type Db = ReturnType<typeof createAdminClient>;

/**
 * Subject of the email thread this enrollment is in: the latest sent email that started a thread
 * (its subject has no "Re:"). Null when no email has been sent yet.
 */
export async function threadSubject(db: Db, enrollmentId: string): Promise<string | null> {
  const { data } = await db
    .from("drafts")
    .select("subject, updated_at, step:campaign_steps!inner(type)")
    .eq("enrollment_id", enrollmentId)
    .eq("kind", "step")
    .eq("status", "sent")
    .eq("step.type", "email")
    .order("updated_at", { ascending: false })
    .limit(20);
  const root = (data ?? []).find((d) => d.subject?.trim() && !/^\s*re\s*:/i.test(d.subject));
  return root?.subject?.trim() ?? null;
}
