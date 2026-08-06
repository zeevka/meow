import { logMutation } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import type { DashboardPayload, ListPayload } from "@/lib/types";

export type SessionResult<T> =
  | { status: "ok"; data: T }
  | { status: "signed-out" }
  | { status: "not-found" }
  | { status: "forbidden" };

function parseRpcJson<T>(input: unknown): T {
  if (!input || typeof input !== "object") {
    throw new Error("Invalid server response");
  }

  return input as T;
}

// The *_with_session RPCs are the security boundary (they check auth.uid()
// themselves), so a JS-side getUser()/getClaims() call before them is
// redundant. Their exception messages are mapped back to a typed result
// instead.
function mapRpcError(error: { message?: string }): SessionResult<never> {
  const message = error.message ?? "";

  if (message.includes("Unauthorized")) {
    return { status: "signed-out" };
  }

  if (message.includes("List not found")) {
    return { status: "not-found" };
  }

  if (message.includes("Not allowed")) {
    return { status: "forbidden" };
  }

  throw Object.assign(new Error(message || "Request failed"), { cause: error });
}

export async function fetchDashboardForSession(): Promise<
  SessionResult<DashboardPayload>
> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_dashboard_by_session");

  if (error) {
    return mapRpcError(error);
  }

  if (!data) {
    return { status: "signed-out" };
  }

  return { status: "ok", data: parseRpcJson<DashboardPayload>(data) };
}

export async function fetchListForSession(
  shareSlug: string,
): Promise<SessionResult<ListPayload>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_list_payload_by_session", {
    p_share_slug: shareSlug,
  });

  if (error) {
    return mapRpcError(error);
  }

  if (!data) {
    return { status: "not-found" };
  }

  return { status: "ok", data: parseRpcJson<ListPayload>(data) };
}

export async function runSessionRpc<T = unknown>(
  name: string,
  args: Record<string, unknown>,
) {
  const supabase = await createClient();
  const startedAt = Date.now();
  const { data, error } = await supabase.rpc(name, args);
  const ms = Date.now() - startedAt;

  if (error) {
    await logMutation({ supabase, rpcName: name, args, ok: false, message: error.message, ms });
    throw error;
  }

  await logMutation({ supabase, rpcName: name, args, data, ok: true, ms });

  return data as T;
}

export type { DashboardPayload, ListPayload };
