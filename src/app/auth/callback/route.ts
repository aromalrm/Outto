import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const nextParam = searchParams.get("next") ?? "/home";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/home";
  const fail = (msg: string) => NextResponse.redirect(`${origin}/sign-in?error=${encodeURIComponent(msg)}`);

  if (!code) return fail("Missing sign-in code. Try again.");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) return fail(error?.message ?? "Sign-in failed.");

  // Invite-only: the auth trigger only creates a profile for invited emails.
  const { data: profile } = await supabase
    .from("users")
    .select("onboarded_at, active")
    .eq("id", data.user.id)
    .maybeSingle();
  if (!profile || !profile.active) {
    await supabase.auth.signOut();
    if (!profile) await createAdminClient().auth.admin.deleteUser(data.user.id);
    return fail("This account isn't invited yet. Ask an admin for an invite.");
  }

  return NextResponse.redirect(`${origin}${profile.onboarded_at ? next : "/onboarding"}`);
}
