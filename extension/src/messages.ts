import type { PageProfile } from "./linkedin";

export type Msg =
  | { type: "status" }
  | { type: "setBase"; base: string }
  | { type: "signIn" }
  | { type: "signOut" }
  | { type: "connect"; senderId?: string; keep?: boolean }
  | { type: "continue"; requestId: string; code?: string }
  | { type: "keep"; senderId: string | null }
  | { type: "me" }
  | {
      type: "addLeads";
      listId?: string;
      listName?: string;
      pageUrl: string;
      profiles: PageProfile[];
    }
  | { type: "openOutto"; path: string };

export type Reply = { ok: true; data: unknown } | { ok: false; error: string };

export async function send<T>(msg: Msg): Promise<T> {
  const r = (await chrome.runtime.sendMessage(msg)) as Reply | undefined;
  if (!r) throw new Error("The extension didn't answer. Reload the page.");
  if (!r.ok) throw new Error(r.error);
  return r.data as T;
}

export type Me = {
  user: { name: string };
  workspace: { id: string; name: string };
  senders: {
    id: string;
    name: string | null;
    handle: string | null;
    provider: string | null;
    status: string;
    mine: boolean;
  }[];
  lists: { id: string; name: string }[];
  can_connect: true | string;
};
