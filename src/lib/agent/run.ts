import "server-only";
import { z } from "zod";
import { runAs, type Actor } from "./actor";
import { OpError, type Op } from "./ops";

export type OpOutcome = { ok: true; data: unknown } | { ok: false; status: number; error: string; issues?: { path: string; message: string }[] };

const issuesOf = (e: z.ZodError) => e.issues.map((i) => ({ path: i.path.join("."), message: i.message }));

/** Validates the input and runs one operation as the actor. Never throws. */
export async function runOp(op: Op, raw: unknown, actor: Actor): Promise<OpOutcome> {
  const parsed = op.input.safeParse(raw ?? {});
  if (!parsed.success) return { ok: false, status: 422, error: "The input isn't valid.", issues: issuesOf(parsed.error) };
  try {
    const data = await runAs(actor, () => (op.run as (i: unknown) => Promise<unknown>)(parsed.data));
    return { ok: true, data: data ?? null };
  } catch (err) {
    if (err instanceof OpError) return { ok: false, status: err.status, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, status: 422, error: "The input isn't valid.", issues: issuesOf(err) };
    // redirect() from a server action would mean a path not meant for agents
    if (err instanceof Error && err.message === "NEXT_REDIRECT") return { ok: false, status: 400, error: "That isn't available over the API." };
    console.error(`op ${op.name}`, err);
    return { ok: false, status: 500, error: "Something went wrong in Outto. Try again." };
  }
}
