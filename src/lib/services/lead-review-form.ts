"use server";

import { redirect } from "next/navigation";
import { resolveReview } from "./lead-source-actions";

/** Form wrapper for the list review panel: one person (lead set) or everyone waiting. */
export async function reviewAction(form: FormData) {
  const listId = String(form.get("list") ?? "");
  const lead = form.get("lead");
  const res = await resolveReview({ listId, leadIds: lead ? [String(lead)] : undefined, add: form.get("add") === "1" });
  if (res.error) redirect(`/leads?list=${encodeURIComponent(listId)}&error=${encodeURIComponent(res.error)}`);
}
