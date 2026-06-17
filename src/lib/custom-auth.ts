import { createClient } from "@/lib/supabase/server";
import type { DashboardPayload, ListPayload } from "@/lib/types";

async function getRpcClient() {
  return createClient();
}

function parseRpcJson<T>(input: unknown): T {
  if (!input || typeof input !== "object") {
    throw new Error("Invalid server response");
  }

  return input as T;
}

export async function fetchDashboardForSession() {
  const supabase = await getRpcClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const { data, error } = await supabase.rpc("get_dashboard_by_session");

  if (error) {
    throw error;
  }

  if (!data) {
    return null;
  }

  return parseRpcJson<DashboardPayload>(data);
}

export async function fetchListForSession(shareSlug: string) {
  const supabase = await getRpcClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const { data, error } = await supabase.rpc("get_list_payload_by_session", {
    p_share_slug: shareSlug,
  });

  if (error) {
    throw error;
  }

  if (!data) {
    return null;
  }

  return parseRpcJson<ListPayload>(data);
}

export async function runSessionRpc<T = unknown>(
  name: string,
  args: Record<string, unknown>,
) {
  const supabase = await getRpcClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Unauthorized");
  }

  const { data, error } = await supabase.rpc(name, args);

  if (error) {
    throw error;
  }

  return data as T;
}

export type { DashboardPayload, ListPayload };
