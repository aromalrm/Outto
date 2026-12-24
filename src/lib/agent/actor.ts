import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Profile } from "@/lib/session";

/**
 * The person an API or MCP request acts as, in the workspace its key belongs to. While set,
 * `createClient()` returns a client signed in as that person and pinned to that workspace,
 * so the service layer works unchanged and row-level security applies as it does in the app.
 */
export type Actor = { user: Profile; keyId: string; workspaceId: string; accessToken: string };

const store = new AsyncLocalStorage<Actor>();

export const currentActor = () => store.getStore() ?? null;
export const runAs = <T,>(actor: Actor, fn: () => Promise<T>) => store.run(actor, fn);
