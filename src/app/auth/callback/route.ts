import { NextResponse } from "next/server";

import { logEvent } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/safe-redirect";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeRedirectPath(searchParams.get("next"));
  const locale = searchParams.get("locale");

  if (!code) {
    return NextResponse.redirect(`${origin}/?auth_error=Missing+code`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(
      `${origin}/?auth_error=${encodeURIComponent(error.message)}`,
    );
  }

  const { error: syncError } = await supabase.rpc("sync_user_after_login", {
    p_locale: locale,
  });

  if (syncError) {
    return NextResponse.redirect(
      `${origin}/?auth_error=${encodeURIComponent(syncError.message)}`,
    );
  }

  await logEvent({ supabase, event: "auth.sign_in", ok: true });

  return NextResponse.redirect(`${origin}${next}`);
}
