import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/lib/env";

const PROTECTED_PREFIXES = ["/lists"];

function isProtectedPath(pathname: string) {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function signInRedirect(request: NextRequest, carry?: NextResponse) {
  const url = new URL("/", request.url);
  url.searchParams.set("next", request.nextUrl.pathname);

  const redirectResponse = NextResponse.redirect(url);
  carry?.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie);
  });

  return redirectResponse;
}

export async function updateSession(request: NextRequest) {
  const response = NextResponse.next({ request });
  const pathname = request.nextUrl.pathname;

  // No Supabase auth cookie at all: skip creating a client and doing any
  // JWT work. get_*_with_session RPCs already reject an anonymous caller,
  // so this only affects whether we redirect early.
  const hasAuthCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-") && cookie.name.includes("auth-token"));

  if (!hasAuthCookie) {
    return isProtectedPath(pathname) ? signInRedirect(request) : response;
  }

  const supabase = createServerClient(
    env.supabaseUrl,
    env.supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  // Verifies the JWT locally via WebCrypto when the project uses an
  // asymmetric signing key, refreshing the session first if it is close to
  // expiry (createServerClient sets autoRefreshToken: false, so this is the
  // only thing keeping server-rendered sessions alive).
  const { data, error } = await supabase.auth.getClaims();

  if ((error || !data?.claims?.sub) && isProtectedPath(pathname)) {
    return signInRedirect(request, response);
  }

  return response;
}
