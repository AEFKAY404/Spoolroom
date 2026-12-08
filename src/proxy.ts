import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { isPublicTool } from "@/lib/public-routes";

const PUBLIC_PATHS = ["/login", "/signup", "/auth", "/setup", "/open-source"];
// Static public pages (v1.9): no session, no Supabase call.
const STATIC_PUBLIC = ["/printers", "/learn", "/robots.txt", "/sitemap.xml", "/opengraph-image"];
// "/join" itself is public: the invitation token lives in the URL fragment.
const PUBLIC_EXACT = ["/join"];
// The public tools (src/lib/public-routes.ts) never touch Supabase, so the proxy doesn't
// either for them: no session refresh, no redirect, nothing that fails when auth is down.

/**
 * Studio cache epoch. Since v1.2.0 /studio is cross-origin isolated (COEP: require-corp), and a
 * worker started from an isolated page must itself be served with COEP. Turbopack's worker
 * bootstrap (`_next/static/immutable/chunks/turbopack-worker-<hash>.js`) is content-addressed
 * and identical across builds, and v1.1.0 served it WITHOUT COEP with a one-year immutable
 * cache. Browsers that used Studio under v1.1.0 still hold that copy, and Chrome refuses to start
 * the worker from it (ERR_BLOCKED_BY_RESPONSE), so model import and G-code preview both fail.
 *
 * The first full load of Studio in a browser without the current epoch cookie (or any load
 * with ?repair-cache=1) answers with `Clear-Site-Data: "cache"`: the browser drops this site's
 * HTTP cache before the page loads its scripts, so the bootstrap is fetched again with today's
 * headers. Only the HTTP cache is cleared; sign-in cookies and storage are untouched. Bump the
 * epoch whenever a change of response headers could make long-cached assets unusable again.
 */
const STUDIO_CACHE_EPOCH = "2";
const STUDIO_CACHE_COOKIE = "sr_cache_epoch";

function isStudioDocument(request: NextRequest, path: string) {
  if (request.method !== "GET" || !(path === "/studio" || path.startsWith("/studio/") || isPublicTool(path))) return false;
  const dest = request.headers.get("sec-fetch-dest");
  // Client-side (RSC) navigations keep the current, non-isolated document: nothing to repair.
  return dest === "document" || (!dest && !request.headers.get("rsc"));
}

function withCacheRepair(request: NextRequest, path: string, response: NextResponse): NextResponse {
  if (!isStudioDocument(request, path)) return response;
  const forced = request.nextUrl.searchParams.has("repair-cache");
  if (!forced && request.cookies.get(STUDIO_CACHE_COOKIE)?.value === STUDIO_CACHE_EPOCH) return response;
  let res = response;
  if (forced) {
    const clean = request.nextUrl.clone();
    clean.searchParams.delete("repair-cache");
    res = NextResponse.redirect(clean, 303);
    for (const c of response.cookies.getAll()) res.cookies.set(c);
  }
  res.headers.set("Clear-Site-Data", '"cache"');
  res.cookies.set(STUDIO_CACHE_COOKIE, STUDIO_CACHE_EPOCH, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure: request.nextUrl.protocol === "https:", httpOnly: true });
  return res;
}

/** Refreshes the Supabase session cookie and gates app routes behind sign-in. */
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const path = request.nextUrl.pathname;

  // Links from before v1.3.0: the household "analyze and register" flow moved to /register.
  // Its deep links (repeat a print, register from Studio) carry these parameters.
  if (path === "/analyze" && (request.nextUrl.searchParams.has("repeat") || request.nextUrl.searchParams.get("from") === "studio")) {
    const to = request.nextUrl.clone();
    to.pathname = "/register";
    return NextResponse.redirect(to, 308);
  }
  // v1.5.0: one Studio. The former Analyze G-code tool opens it (G-code goes straight to Preview).
  if (path === "/analyze") {
    const to = request.nextUrl.clone();
    to.pathname = "/slice";
    return NextResponse.redirect(to, 307);
  }
  if (isPublicTool(path)) return withCacheRepair(request, path, NextResponse.next());
  if (STATIC_PUBLIC.some((p) => path === p || path.startsWith(`${p}/`))) return NextResponse.next();
  // Design prototypes (src/app/lab): development builds only; the pages 404 in production.
  if (process.env.NODE_ENV !== "production" && path.startsWith("/lab/")) return NextResponse.next();
  if (!url || !key) {
    if (path === "/setup") return NextResponse.next();
    return NextResponse.redirect(new URL("/setup", request.url));
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const isPublic = PUBLIC_EXACT.includes(path) || PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

  if (!signedIn && !isPublic && !path.startsWith("/api/")) {
    const login = new URL("/login", request.url);
    if (path !== "/") login.searchParams.set("next", path + request.nextUrl.search);
    return NextResponse.redirect(login);
  }
  if (signedIn && (path === "/login" || path === "/signup")) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }
  return withCacheRepair(request, path, response);
}

export const config = {
  // Static engine and licence files need no session (and stay cacheable).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|sw.js|manifest.webmanifest|icons/|mascot/|awards/|geometry/|fonts/|workers/|engines/|profiles/|licenses/|.*\\.(?:svg|png|jpg|jpeg|webp|gcode)$).*)"],
};
