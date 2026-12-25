import { after } from "next/server";

import { RpcError } from "@/lib/api-errors";
import { logMutation } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import type { DashboardPayload, ListPayload } from "@/lib/types";

export type SessionResult<T> =
  | { status: "ok"; data: T }
  | { status: "signed-out" }
  | { status: "not-found" }
  | { status: "forbidden" };

type SupabaseRpcError = { message?: string; code?: string; details?: string | null };

function parseRpcJson<T>(input: unknown): T {
  if (!input || typeof input !== "object") {
    throw new Error("Invalid server response");
  }

  return input as T;
}

function toRpcError(error: SupabaseRpcError, httpStatus: number) {
  return new RpcError(error.message ?? "", {
    code: error.code,
    details: error.details ?? null,
    httpStatus,
  });
}

// The *_with_session RPCs are the security boundary (they check auth.uid()
// themselves), so a JS-side getUser()/getClaims() call before them is
// redundant. Their exception messages are mapped back to a typed result
// instead.
function mapRpcError(error: SupabaseRpcError, httpStatus: number): SessionResult<never> {
  const message = error.message ?? "";

  if (message.includes("Unauthorized") || httpStatus === 401 || error.code === "PGRST301") {
    return { status: "signed-out" };
  }

  if (message.includes("List not found")) {
    return { status: "not-found" };
  }

  if (message.includes("Not allowed")) {
    return { status: "forbidden" };
  }

  throw toRpcError(error, httpStatus);
}

export async function fetchDashboardForSession(): Promise<
  SessionResult<DashboardPayload>
> {
  const supabase = await createClient();
  const { data, error, status } = await supabase.rpc("get_dashboard_by_session");

  if (error) {
    return mapRpcError(error, status);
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
  // Taken before the read so a snapshot is never credited with changes that
  // landed after it was read.
  const fetchedAt = new Date().toISOString();
  const { data, error, status } = await supabase.rpc("get_list_payload_by_session", {
    p_share_slug: shareSlug,
  });

  if (error) {
    return mapRpcError(error, status);
  }

  if (!data) {
    return { status: "not-found" };
  }

  return {
    status: "ok",
    data: { ...parseRpcJson<ListPayload>(data), fetched_at: fetchedAt },
  };
}

export async function runSessionRpc<T = unknown>(
  name: string,
  args: Record<string, unknown>,
) {
  const supabase = await createClient();
  const startedAt = Date.now();
  const { data, error, status } = await supabase.rpc(name, args);
  const ms = Date.now() - startedAt;

  // Logging needs extra lookups (actor, list title); run it after the
  // response is sent so it never adds latency to the user's action.
  after(() =>
    logMutation({
      supabase,
      rpcName: name,
      args,
      data: error ? undefined : data,
      ok: !error,
      message: error?.message,
      ms,
    }),
  );

  if (error) {
    throw toRpcError(error, status);
  }

  return data as T;
}

export type { DashboardPayload, ListPayload };
