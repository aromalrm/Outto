"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser, requireWorkspace } from "@/lib/session";
import { currentActor } from "@/lib/agent/actor";
import { redirectWith } from "./core";
import { checkAuthorize, issueCode, originFrom, type AuthorizeParams } from "./server";

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

/** Allow or Deny on the consent screen. Everything is checked again: the form's fields came from the browser. */
export async function decideAuthorization(form: FormData) {
  if (currentActor()) throw new Error("Not available over the API.");
  const me = await requireUser();
  const p: AuthorizeParams = {};
  for (const k of FIELDS) {
    const v = form.get(k);
    if (typeof v === "string" && v) p[k] = v;
  }
  const origin = originFrom(await headers());
  const check = await checkAuthorize(p, origin);
  if (!check.ok) {
    if (check.fatal) redirect(`/oauth/authorize?error=${encodeURIComponent(check.message)}`);
    redirect(redirectWith(check.redirectUri, { error: check.error, error_description: check.message, state: p.state, iss: origin }));
  }
  if (form.get("decision") !== "allow") {
    redirect(redirectWith(check.redirectUri, { error: "access_denied", error_description: "The person declined.", state: p.state, iss: origin }));
  }
  const { all } = await requireWorkspace();
  const ws = all.find((w) => w.id === form.get("workspace_id") && !w.archived_at);
  if (!ws) redirect(`/oauth/authorize?error=${encodeURIComponent("Pick a workspace you can open.")}`);
  const code = await issueCode({
    client_id: check.client.client_id,
    redirect_uri: check.redirectUri,
    code_challenge: p.code_challenge!,
    resource: p.resource,
    userId: me.id,
    workspaceId: ws.id,
  });
  redirect(redirectWith(check.redirectUri, { code, state: p.state, iss: origin }));
}
