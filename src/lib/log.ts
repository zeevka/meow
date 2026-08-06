import type { SupabaseClient } from "@supabase/supabase-js";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function stringField(value: unknown, key: string): string | null {
  const field = asRecord(value)?.[key];
  return typeof field === "string" ? field : null;
}

type RpcLogSpec = {
  event: string;
  target?: (data: unknown, args: Record<string, unknown>) => string | null;
  listId?: (data: unknown, args: Record<string, unknown>) => string | null;
};

const itemLogSpec = (event: string): RpcLogSpec => ({
  event,
  target: (data) => stringField(data, "name"),
  listId: (data) => stringField(data, "list_id"),
});

const listLogSpec = (event: string): RpcLogSpec => ({
  event,
  target: (data) => stringField(data, "title"),
  listId: (data) => stringField(data, "id"),
});

const argsListIdSpec = (event: string): RpcLogSpec => ({
  event,
  listId: (_data, args) => (typeof args.p_list_id === "string" ? args.p_list_id : null),
});

// Maps the RPC name used by runSessionRpc() to a readable event name plus
// how to pull a human target/list out of the RPC's own return value (most
// *_with_session functions return the row they just touched, so this is
// free). RPCs not listed here still get logged under their raw name.
const RPC_EVENTS: Record<string, RpcLogSpec> = {
  add_list_item_with_session: itemLogSpec("item.add"),
  update_list_item_name_with_session: itemLogSpec("item.rename"),
  archive_list_item_with_session: itemLogSpec("item.archive"),
  set_list_item_in_cart_with_session: itemLogSpec("item.mark_cart"),
  restore_archived_item_with_session: itemLogSpec("item.restore"),
  delete_list_item_with_session: itemLogSpec("item.delete"),
  update_list_item_category_with_session: itemLogSpec("item.set_category"),
  set_list_item_tags_with_session: itemLogSpec("item.set_tags"),
  set_list_item_amount_with_session: itemLogSpec("item.set_amount"),
  bulk_archive_active_items_with_session: argsListIdSpec("item.bulk_archive"),
  bulk_restore_archived_items_with_session: argsListIdSpec("item.bulk_restore"),
  bulk_update_list_item_categories_with_session: argsListIdSpec("item.bulk_set_category"),
  create_list_category_with_session: {
    event: "category.create",
    target: (data) => stringField(data, "label"),
    listId: (data) => stringField(data, "list_id"),
  },
  update_list_category_with_session: {
    event: "category.rename",
    target: (data) => stringField(data, "label"),
    listId: (data) => stringField(data, "list_id"),
  },
  delete_list_category_with_session: { event: "category.delete" },
  reorder_list_categories_with_session: argsListIdSpec("category.reorder"),
  create_list_tag_with_session: {
    event: "tag.create",
    target: (data) => stringField(data, "label"),
    listId: (data) => stringField(data, "list_id"),
  },
  update_list_tag_with_session: {
    event: "tag.rename",
    target: (data) => stringField(data, "label"),
    listId: (data) => stringField(data, "list_id"),
  },
  delete_list_tag_with_session: { event: "tag.delete" },
  reorder_list_tags_with_session: argsListIdSpec("tag.reorder"),
  start_shopping_with_session: listLogSpec("shopping.start"),
  finish_shopping_with_session: listLogSpec("shopping.finish"),
  create_list_with_session: listLogSpec("list.create"),
  rename_list_with_session: listLogSpec("list.rename"),
  update_profile_locale_with_session: { event: "profile.locale" },
};

type ListTitleCacheEntry = { title: string; expiresAt: number };

const LIST_TITLE_CACHE = new Map<string, ListTitleCacheEntry>();
const LIST_TITLE_TTL_MS = 60_000;

async function resolveListTitle(
  supabase: SupabaseClient,
  listId: string | null,
): Promise<string | null> {
  if (!listId) {
    return null;
  }

  const cached = LIST_TITLE_CACHE.get(listId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.title;
  }

  const { data } = await supabase
    .from("lists")
    .select("title")
    .eq("id", listId)
    .maybeSingle();

  const title = typeof data?.title === "string" ? data.title : null;
  if (title) {
    LIST_TITLE_CACHE.set(listId, { title, expiresAt: Date.now() + LIST_TITLE_TTL_MS });
  }

  return title;
}

async function resolveActorName(supabase: SupabaseClient): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;

  if (!user) {
    return null;
  }

  const metadata = user.user_metadata as Record<string, unknown> | undefined;
  const name =
    (typeof metadata?.full_name === "string" ? metadata.full_name : null) ??
    (typeof metadata?.name === "string" ? metadata.name : null) ??
    user.email ??
    user.id;

  return name;
}

export async function logMutation(params: {
  supabase: SupabaseClient;
  rpcName: string;
  args: Record<string, unknown>;
  data?: unknown;
  ok: boolean;
  message?: string;
  ms: number;
}) {
  try {
    const spec = RPC_EVENTS[params.rpcName];
    const listId = spec?.listId?.(params.data, params.args) ?? null;

    const [actor, list] = await Promise.all([
      resolveActorName(params.supabase),
      resolveListTitle(params.supabase, listId),
    ]);

    const line: Record<string, unknown> = {
      evt: spec?.event ?? params.rpcName,
      actor,
      ok: params.ok,
      ms: params.ms,
    };

    const target = spec?.target?.(params.data, params.args) ?? null;
    if (list) {
      line.list = list;
    }
    if (target) {
      line.target = target;
    }
    if (!params.ok && params.message) {
      line.error = params.message;
    }

    console.log(JSON.stringify(line));
  } catch {
    // A logging failure must never break the mutation it is describing.
  }
}

export async function logEvent(params: {
  supabase: SupabaseClient;
  event: string;
  ok: boolean;
  message?: string;
  actorOverride?: string | null;
}) {
  try {
    const actor = params.actorOverride ?? (await resolveActorName(params.supabase));
    const line: Record<string, unknown> = {
      evt: params.event,
      actor,
      ok: params.ok,
    };

    if (!params.ok && params.message) {
      line.error = params.message;
    }

    console.log(JSON.stringify(line));
  } catch {
    // A logging failure must never break the request it is describing.
  }
}
