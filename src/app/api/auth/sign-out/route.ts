import { NextResponse } from "next/server";

import { logEvent } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

export async function POST() {
  const supabase = await createClient();

  // The actor's session is gone once signOut() resolves, so capture the
  // name before signing out or there is nobody left to log.
  await logEvent({ supabase, event: "auth.sign_out", ok: true });

  await supabase.auth.signOut();
  return NextResponse.json({ ok: true });
}
