import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isAppHost } from "@/lib/brand/host";

// API and MCP requests carry their own key, checked in the route
const PUBLIC = ["/", "/sign-in", "/auth", "/api/webhooks", "/api/cron", "/api/v1", "/api/mcp", "/api/oauth", "/api/extension", "/.well-known"];

function isPublic(pathname: string) {
  return PUBLIC.some((p) => (p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(p + "/")));
}

export async function proxy(request: NextRequest) {
  // an organization's own domain is the app, not Outto's marketing site
  if (request.nextUrl.pathname === "/") {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
    if (!isAppHost(host, process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000")) return NextResponse.redirect(new URL("/home", request.url));
  }
  // webhooks, schedules, the API and MCP authenticate themselves: skip the session refresh
  if (request.nextUrl.pathname.startsWith("/api/") && isPublic(request.nextUrl.pathname)) return NextResponse.next();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    // Not configured yet: allow public pages, send app routes to sign-in (which explains setup).
    if (isPublic(request.nextUrl.pathname)) return NextResponse.next();
    return NextResponse.redirect(new URL("/sign-in?setup=1", request.url));
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  if (!user && !isPublic(pathname)) {
    const to = new URL("/sign-in", request.url);
    // keep the query: the OAuth consent screen needs it after sign-in
    to.searchParams.set("next", pathname + request.nextUrl.search);
    return NextResponse.redirect(to);
  }
  if (user && pathname === "/sign-in") {
    return NextResponse.redirect(new URL("/home", request.url));
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)"],
};
