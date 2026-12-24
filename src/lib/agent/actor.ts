import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Profile } from "@/lib/session";

/**
 * The person an API or MCP request acts as. While set, `createClient()` returns the service-role
 * client and `requireUser()` returns this person, so the service layer works unchanged.
 * Access is then checked in code: the key belongs to an active member, and admin-only operations
 * are not offered to agents.
 */
export type Actor = { user: Profile; keyId: string };

const store = new AsyncLocalStorage<Actor>();

export const currentActor = () => store.getStore() ?? null;
export const runAs = <T,>(actor: Actor, fn: () => Promise<T>) => store.run(actor, fn);
