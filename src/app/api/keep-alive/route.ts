import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    // Use an anonymous client so this probe never needs a user session.
    const supabase = createClient(env.supabaseUrl, env.supabasePublishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
      },
    });

    // HEAD executes the query without returning any list data. RLS still applies.
    const { error } = await supabase
      .from("lists")
      .select("id", { head: true })
      .limit(1)
      .abortSignal(AbortSignal.timeout(5000));

    if (error) throw error;

    return NextResponse.json({ ok: true }, { headers });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers });
  }
}
