import { normalizeProductName } from "@/lib/normalize";
import type { ListItemRecord, ListMutation, ListPayload } from "@/lib/types";

/**
 * Pure, deterministic reducers: one per mutation kind, each mirroring what
 * the matching *_with_session RPC does in Postgres.
 *
 * They serve two purposes with a single implementation:
 *   1. the instant (optimistic) UI when the user acts, and
 *   2. re-applying not-yet-acknowledged changes on top of every snapshot the
 *      server sends, so a stale or slow response can never make a change
 *      the user just made visibly disappear and come back.
 *
 * Because of (2) every reducer must be idempotent and must tolerate the
 * target having changed or vanished in the meantime (another device may
 * have edited or deleted it). Timestamps come from mutation.createdAt, not
 * from "now", so re-applying a change yields the exact same result.
 */

function updateItem(
  payload: ListPayload,
  itemId: string,
  update: (item: ListItemRecord) => ListItemRecord | null,
): ListPayload {
  let changed = false;
  const items: ListItemRecord[] = [];

  for (const item of payload.items) {
    if (item.id !== itemId) {
      items.push(item);
      continue;
    }

    changed = true;
    const next = update(item);
    if (next) {
      items.push(next);
    }
  }

  return changed ? { ...payload, items } : payload;
}

function updateItems(
  payload: ListPayload,
  update: (item: ListItemRecord) => ListItemRecord,
): ListPayload {
  let changed = false;
  const items = payload.items.map((item) => {
    const next = update(item);
    if (next !== item) {
      changed = true;
    }
    return next;
  });

  return changed ? { ...payload, items } : payload;
}

function sortItems(items: ListItemRecord[]) {
  return [...items].sort(
    (left, right) =>
      left.sort_index - right.sort_index ||
      left.created_at.localeCompare(right.created_at),
  );
}

export function applyMutation(
  payload: ListPayload,
  mutation: ListMutation,
): ListPayload {
  const at = mutation.createdAt;

  switch (mutation.kind) {
    case "add": {
      if (payload.items.some((item) => item.id === mutation.itemId)) {
        return payload;
      }

      const name = mutation.name.trim();
      const item: ListItemRecord = {
        id: mutation.itemId,
        list_id: mutation.listId,
        name,
        normalized_name: normalizeProductName(name),
        category: null,
        category_source: null,
        tag_ids: [],
        amount: 1,
        status: "active",
        sort_index: mutation.sortIndex,
        created_by: payload.viewer.id,
        updated_by: payload.viewer.id,
        archived_at: null,
        deleted_at: null,
        created_at: at,
        updated_at: at,
        last_mutation_id: mutation.mutationId,
        last_mutation_device_id: mutation.deviceId,
      };

      return { ...payload, items: sortItems([...payload.items, item]) };
    }

    case "updateName": {
      const name = mutation.name.trim();
      return updateItem(payload, mutation.itemId, (item) => ({
        ...item,
        name,
        normalized_name: normalizeProductName(name),
        updated_at: at,
      }));
    }

    case "setCategory":
      return updateItem(payload, mutation.itemId, (item) => ({
        ...item,
        category: mutation.category,
        category_source: mutation.category === null ? null : "manual",
        updated_at: at,
      }));

    case "setTags":
      return updateItem(payload, mutation.itemId, (item) => ({
        ...item,
        tag_ids: [...new Set(mutation.tagIds)],
        updated_at: at,
      }));

    case "setAmount":
      // Mirrors set_list_item_amount_with_session: 0 means bought (archived);
      // any amount on an archived item revives it at the given sort index.
      return updateItem(payload, mutation.itemId, (item) => {
        if (mutation.amount === 0) {
          return {
            ...item,
            amount: 0,
            status: "archived",
            archived_at: at,
            updated_at: at,
          };
        }

        if (item.status === "archived") {
          return {
            ...item,
            amount: mutation.amount,
            status: "active",
            archived_at: null,
            sort_index: mutation.sortIndex,
            updated_at: at,
          };
        }

        return { ...item, amount: mutation.amount, updated_at: at };
      });

    case "markInCart":
      return updateItem(payload, mutation.itemId, (item) => ({
        ...item,
        status: "in_cart",
        archived_at: null,
        updated_at: at,
      }));

    case "archive":
      return updateItem(payload, mutation.itemId, (item) => ({
        ...item,
        status: "archived",
        archived_at: at,
        updated_at: at,
      }));

    case "restore":
      return updateItem(payload, mutation.itemId, (item) => ({
        ...item,
        status: "active",
        archived_at: null,
        sort_index: mutation.sortIndex,
        amount: Math.max(item.amount ?? 1, 1),
        updated_at: at,
      }));

    case "delete":
      return updateItem(payload, mutation.itemId, () => null);

    case "startShopping":
      return payload.list.shopping_mode_enabled
        ? payload
        : { ...payload, list: { ...payload.list, shopping_mode_enabled: true } };

    case "finishShopping": {
      const archived = updateItems(payload, (item) =>
        item.status === "in_cart"
          ? { ...item, status: "archived", archived_at: at, updated_at: at }
          : item,
      );

      return archived.list.shopping_mode_enabled
        ? { ...archived, list: { ...archived.list, shopping_mode_enabled: false } }
        : archived;
    }

    case "archiveAll":
      return updateItems(payload, (item) =>
        item.status === "active"
          ? { ...item, status: "archived", archived_at: at, updated_at: at }
          : item,
      );

    case "restoreAll": {
      // Mirrors bulk_restore_archived_items_with_session: most recently
      // archived first, appended after the current highest sort index.
      const base = Math.max(0, ...payload.items.map((item) => item.sort_index));
      const order = payload.items
        .filter((item) => item.status === "archived")
        .sort(
          (left, right) =>
            (right.archived_at ?? "").localeCompare(left.archived_at ?? "") ||
            right.updated_at.localeCompare(left.updated_at),
        )
        .map((item) => item.id);

      if (order.length === 0) {
        return payload;
      }

      const rank = new Map(order.map((id, index) => [id, index + 1]));
      return {
        ...payload,
        items: sortItems(
          payload.items.map((item) =>
            rank.has(item.id)
              ? {
                  ...item,
                  status: "active",
                  archived_at: null,
                  sort_index: base + (rank.get(item.id) ?? 0),
                  amount: Math.max(item.amount ?? 1, 1),
                  updated_at: at,
                }
              : item,
          ),
        ),
      };
    }

    case "renameList": {
      const title = mutation.title.trim();
      return payload.list.title === title
        ? payload
        : { ...payload, list: { ...payload.list, title } };
    }

    case "clearAiCategories":
      return updateItems(payload, (item) =>
        item.category != null && item.category_source === "ai"
          ? { ...item, category: null, category_source: null, updated_at: at }
          : item,
      );
  }
}

/** The item a mutation targets, if it targets exactly one. */
export function mutationItemId(mutation: ListMutation): string | null {
  return "itemId" in mutation ? mutation.itemId : null;
}
