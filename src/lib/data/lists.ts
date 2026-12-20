import { apiJson } from "@/lib/http";
import type {
  ListCategoryRecord,
  ListItemRecord,
  ListMutation,
  ListPayload,
  ListRecord,
  ListTagRecord,
  ProfileRecord,
} from "@/lib/types";

export const listQueryKey = (shareSlug: string) => ["list", shareSlug] as const;
export const dashboardQueryKey = ["dashboard"] as const;

export async function fetchListPayloadBySlug(
  shareSlug: string,
  signal?: AbortSignal,
): Promise<ListPayload> {
  return apiJson<ListPayload>(`/api/lists/by-slug/${encodeURIComponent(shareSlug)}`, {
    method: "GET",
    signal,
    timeoutMs: 20_000,
  });
}

export async function createList(title: string, locale: string | null) {
  return apiJson<ListRecord>("/api/lists", {
    method: "POST",
    body: JSON.stringify({ title, locale }),
  });
}

export async function renameList(listId: string, title: string) {
  return apiJson<ListRecord>(`/api/lists/${listId}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

export async function startShopping(listId: string) {
  return apiJson<ListRecord>(`/api/lists/${listId}`, {
    method: "PATCH",
    body: JSON.stringify({
      action: "shoppingMode",
      state: "start",
    }),
  });
}

export async function finishShopping(params: {
  listId: string;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListRecord>(`/api/lists/${params.listId}`, {
    method: "PATCH",
    body: JSON.stringify({
      action: "shoppingMode",
      state: "finish",
      deviceId: params.deviceId,
      mutationId: params.mutationId,
    }),
  });
}

export async function bulkArchiveActiveItems(params: {
  listId: string;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<{ updated: ListItemRecord[] }>("/api/list-items/bulk", {
    method: "POST",
    body: JSON.stringify({
      action: "archiveAll",
      ...params,
    }),
  });
}

export async function bulkRestoreArchivedItems(params: {
  listId: string;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<{ updated: ListItemRecord[] }>("/api/list-items/bulk", {
    method: "POST",
    body: JSON.stringify({
      action: "restoreAll",
      ...params,
    }),
  });
}

export async function updateProfileLocale(locale: "en" | "he") {
  return apiJson<ProfileRecord>("/api/profile/locale", {
    method: "PATCH",
    body: JSON.stringify({ locale }),
  });
}

export async function addListItem(params: {
  listId: string;
  itemId: string;
  name: string;
  sortIndex: number;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "add",
      ...params,
    }),
  });
}

export async function updateListItemName(params: {
  itemId: string;
  name: string;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "rename",
      ...params,
    }),
  });
}

export async function archiveListItem(params: {
  itemId: string;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "archive",
      ...params,
    }),
  });
}

export async function markItemInCart(params: {
  itemId: string;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "markInCart",
      ...params,
    }),
  });
}

export async function restoreArchivedItem(params: {
  itemId: string;
  sortIndex: number;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "restore",
      ...params,
    }),
  });
}

export async function deleteListItem(params: {
  itemId: string;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "delete",
      ...params,
    }),
  });
}

export async function setItemCategory(params: {
  itemId: string;
  category: string | null;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "setCategory",
      ...params,
    }),
  });
}

export async function setItemTags(params: {
  itemId: string;
  tagIds: string[];
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "setTags",
      ...params,
    }),
  });
}

export async function setItemAmount(params: {
  itemId: string;
  amount: number;
  sortIndex: number;
  deviceId: string;
  mutationId: string;
}) {
  return apiJson<ListItemRecord>("/api/list-items", {
    method: "POST",
    body: JSON.stringify({
      action: "setAmount",
      ...params,
    }),
  });
}

export async function createListCategory(
  listId: string,
  params: { label: string; color: string },
) {
  return apiJson<ListCategoryRecord>(`/api/lists/${listId}/categories`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export async function renameListCategory(
  listId: string,
  categoryId: string,
  params: { label?: string; color?: string },
) {
  return apiJson<ListCategoryRecord>(`/api/lists/${listId}/categories/${categoryId}`, {
    method: "PATCH",
    body: JSON.stringify(params),
  });
}

export async function deleteListCategory(listId: string, categoryId: string) {
  return apiJson<{ id: string }>(`/api/lists/${listId}/categories/${categoryId}`, {
    method: "DELETE",
  });
}

export async function clearListItemCategories(shareSlug: string) {
  return apiJson<{ updated: ListItemRecord[] }>("/api/list-items/clear-categories", {
    method: "POST",
    body: JSON.stringify({ shareSlug }),
  });
}

export async function classifyListItems(
  shareSlug: string,
  options: { allowNewCategories: boolean; scope: "all" | "uncategorized" },
) {
  return apiJson<{
    updated: ListItemRecord[];
    createdCategories: ListCategoryRecord[];
  }>("/api/list-items/classify", {
    method: "POST",
    body: JSON.stringify({ shareSlug, ...options }),
    // The model call can legitimately take a while.
    timeoutMs: 90_000,
  });
}

export async function reorderListCategories(listId: string, categoryIds: string[]) {
  return apiJson<{ ok: true }>(`/api/lists/${listId}/categories/reorder`, {
    method: "POST",
    body: JSON.stringify({ categoryIds }),
  });
}

export async function createListTag(
  listId: string,
  params: { label: string; icon: string },
) {
  return apiJson<ListTagRecord>(`/api/lists/${listId}/tags`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export async function renameListTag(
  listId: string,
  tagId: string,
  params: { label?: string; icon?: string },
) {
  return apiJson<ListTagRecord>(`/api/lists/${listId}/tags/${tagId}`, {
    method: "PATCH",
    body: JSON.stringify(params),
  });
}

export async function deleteListTag(listId: string, tagId: string) {
  return apiJson<{ id: string }>(`/api/lists/${listId}/tags/${tagId}`, {
    method: "DELETE",
  });
}

export async function reorderListTags(listId: string, tagIds: string[]) {
  return apiJson<{ ok: true }>(`/api/lists/${listId}/tags/reorder`, {
    method: "POST",
    body: JSON.stringify({ tagIds }),
  });
}

/**
 * Sends one outbox entry to the server. Every endpoint used here is
 * idempotent for a given mutation, so the outbox may resend after an
 * ambiguous failure (timeout, dropped response) without side effects.
 */
export async function sendListMutation(mutation: ListMutation): Promise<unknown> {
  switch (mutation.kind) {
    case "add":
      return addListItem({
        listId: mutation.listId,
        itemId: mutation.itemId,
        name: mutation.name,
        sortIndex: mutation.sortIndex,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "updateName":
      return updateListItemName({
        itemId: mutation.itemId,
        name: mutation.name,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "startShopping":
      return startShopping(mutation.listId);
    case "finishShopping":
      return finishShopping({
        listId: mutation.listId,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "markInCart":
      return markItemInCart({
        itemId: mutation.itemId,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "archive":
      return archiveListItem({
        itemId: mutation.itemId,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "restore":
      return restoreArchivedItem({
        itemId: mutation.itemId,
        sortIndex: mutation.sortIndex,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "delete":
      return deleteListItem({
        itemId: mutation.itemId,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "setCategory":
      return setItemCategory({
        itemId: mutation.itemId,
        category: mutation.category,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "setTags":
      return setItemTags({
        itemId: mutation.itemId,
        tagIds: mutation.tagIds,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "setAmount":
      return setItemAmount({
        itemId: mutation.itemId,
        amount: mutation.amount,
        sortIndex: mutation.sortIndex,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "archiveAll":
      return bulkArchiveActiveItems({
        listId: mutation.listId,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "restoreAll":
      return bulkRestoreArchivedItems({
        listId: mutation.listId,
        deviceId: mutation.deviceId,
        mutationId: mutation.mutationId,
      });
    case "renameList":
      return renameList(mutation.listId, mutation.title);
    case "clearAiCategories":
      return clearListItemCategories(mutation.shareSlug);
  }
}
