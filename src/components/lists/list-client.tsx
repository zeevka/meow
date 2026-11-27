"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  Copy,
  LoaderCircle,
  Settings,
  Signal,
  SignalZero,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { CollaboratorChip } from "@/components/lists/collaborator-chip";
import { Composer } from "@/components/lists/composer";
import { DeleteItemDialog } from "@/components/lists/delete-item-dialog";
import { ItemRow } from "@/components/lists/item-row";
import { SortToggle, type SortMode } from "@/components/lists/sort-toggle";
import { TagFilterBar } from "@/components/lists/tag-filter-bar";
import { DEFAULT_CUSTOM_CATEGORY_COLOR } from "@/lib/categories";
import { DEFAULT_TAG_ICON } from "@/lib/tag-icons";
import {
  addListItem,
  applyOptimisticAdd,
  applyOptimisticItemChange,
  archiveListItem,
  bulkArchiveActiveItems,
  bulkRestoreArchivedItems,
  classifyListItems,
  clearListItemCategories,
  createListCategory,
  createListTag,
  reorderListCategories,
  reorderListTags,
  finishShopping,
  deleteListCategory,
  deleteListTag,
  renameListCategory,
  renameListTag,
  deleteListItem,
  fetchListPayloadBySlug,
  listQueryKey,
  markItemInCart,
  renameList,
  replayOfflineMutation,
  restoreArchivedItem,
  setItemAmount,
  setItemCategory,
  setItemTags,
  startShopping,
  updateListItemName,
  updateProfileLocale,
} from "@/lib/data/lists";
import {
  enqueueOfflineMutation,
  getDeviceId,
  readOfflineQueue,
  removeOfflineMutation,
} from "@/lib/offline-queue";
import { copy, getDirection, type AppLocale } from "@/lib/i18n";
import { normalizeProductName } from "@/lib/normalize";
import type { ListCategoryRecord, ListItemRecord, ListPayload, OfflineMutation } from "@/lib/types";
import { isNetworkLikeError } from "@/lib/utils";

const SettingsSheet = dynamic(
  () => import("@/components/lists/settings-sheet").then((mod) => mod.SettingsSheet),
  { ssr: false },
);

type ListClientProps = {
  initialData: ListPayload;
};

const sortStorageKey = "pantry-sort-mode";

export function ListClient({ initialData }: ListClientProps) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(true);
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("time");
  const [busyClassify, setBusyClassify] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<Pick<ListItemRecord, "id" | "name"> | null>(null);
  const [busyBulk, setBusyBulk] = useState<"archive" | "restore" | "clear" | null>(null);
  const [busyShopping, setBusyShopping] = useState<"start" | "finish" | null>(null);
  const [busyCategoryId, setBusyCategoryId] = useState<string | null>(null);
  const [busyCreateCategory, setBusyCreateCategory] = useState(false);
  const [busyTagId, setBusyTagId] = useState<string | null>(null);
  const [busyCreateTag, setBusyCreateTag] = useState(false);
  // Deliberately not persisted: a filter that survives a reload reads as
  // "my items disappeared".
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [online, setOnline] = useState(
    typeof window === "undefined" ? true : window.navigator.onLine,
  );
  const [pendingCount, setPendingCount] = useState(
    readOfflineQueue(initialData.list.share_slug).length,
  );

  const { data, refetch, isFetching } = useQuery({
    queryKey: listQueryKey(initialData.list.share_slug),
    initialData,
    queryFn: async () => fetchListPayloadBySlug(initialData.list.share_slug),
    refetchInterval: (query) => {
      const payload = query.state.data as ListPayload | undefined;
      return payload?.list.shopping_mode_enabled ? 2000 : 10000;
    },
    refetchOnWindowFocus: true,
  });

  const locale: AppLocale = data.profile?.locale === "he" ? "he" : "en";
  const t = copy[locale];
  const queryKey = listQueryKey(data.list.share_slug);
  const shoppingMode = data.list.shopping_mode_enabled;
  const customCategories = data.categories ?? [];
  const tags = useMemo(() => data.tags ?? [], [data.tags]);
  // A collaborator can delete a tag mid-session; drop it from the filter
  // rather than silently hiding everything.
  const activeTagFilter = useMemo(
    () => tagFilter.filter((id) => tags.some((tag) => tag.id === id)),
    [tagFilter, tags],
  );
  const matchesTagFilter = useCallback(
    (item: ListItemRecord) =>
      activeTagFilter.every((id) => (item.tag_ids ?? []).includes(id)),
    [activeTagFilter],
  );

  // Unfiltered: these drive duplicate checks and bulk actions.
  const activeItems = data.items.filter((item) => item.status === "active");
  const cartItems = [...data.items]
    .filter((item) => item.status === "in_cart")
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at));
  const displayItems = useMemo(() => {
    if (sortMode === "time") {
      return [...activeItems].sort((left, right) => left.sort_index - right.sort_index);
    }

    const categoryOrder = new Map(
      (data.categories ?? []).map((category, index) => [category.id, index]),
    );

    return [...activeItems].sort((left, right) => {
      const leftRank =
        left.category == null ? Number.POSITIVE_INFINITY : (categoryOrder.get(left.category) ?? Number.POSITIVE_INFINITY);
      const rightRank =
        right.category == null ? Number.POSITIVE_INFINITY : (categoryOrder.get(right.category) ?? Number.POSITIVE_INFINITY);

      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }

      return left.sort_index - right.sort_index;
    });
  }, [activeItems, data.categories, sortMode]);
  const archivedItems = [...data.items]
    .filter((item) => item.status === "archived")
    .sort((left, right) =>
      (right.archived_at ?? right.updated_at).localeCompare(
        left.archived_at ?? left.updated_at,
      ),
    );
  const aiCategorizedCount = data.items.filter(
    (item) =>
      item.deleted_at == null &&
      item.category != null &&
      item.category_source === "ai",
  ).length;

  // Filtered: what actually renders, and what the section counters report.
  const visibleActiveItems = displayItems.filter(matchesTagFilter);
  const visibleCartItems = cartItems.filter(matchesTagFilter);
  const visibleArchivedItems = archivedItems.filter(matchesTagFilter);
  const isFiltering = activeTagFilter.length > 0;

  useEffect(() => {
    const fromStorage = window.localStorage.getItem(sortStorageKey);
    if (fromStorage === "time" || fromStorage === "category") {
      window.setTimeout(() => {
        setSortMode(fromStorage);
      }, 0);
    }
  }, []);

  useEffect(() => {
    function updateOnlineState() {
      setOnline(window.navigator.onLine);
    }

    window.addEventListener("online", updateOnlineState);
    window.addEventListener("offline", updateOnlineState);

    return () => {
      window.removeEventListener("online", updateOnlineState);
      window.removeEventListener("offline", updateOnlineState);
    };
  }, []);

  useEffect(() => {
    if (!online) {
      return;
    }

    let cancelled = false;

    async function flushQueue() {
      const queue = readOfflineQueue(data.list.share_slug);
      if (queue.length === 0) {
        setPendingCount(0);
        return;
      }

      for (const mutation of queue) {
        if (cancelled) {
          return;
        }

        try {
          await replayOfflineMutation(mutation);
          removeOfflineMutation(data.list.share_slug, mutation.id);
        } catch (error) {
          if (isNetworkLikeError(error)) {
            break;
          }

          removeOfflineMutation(data.list.share_slug, mutation.id);
          await refetch();
        }
      }

      setPendingCount(readOfflineQueue(data.list.share_slug).length);
      await refetch();
    }

    void flushQueue();

    return () => {
      cancelled = true;
    };
  }, [data.list.share_slug, online, refetch]);

  async function runQueuedMutation(
    optimistic: (current: ListPayload) => ListPayload,
    remote: () => Promise<unknown>,
    offlineMutation: OfflineMutation,
  ) {
    const previous = queryClient.getQueryData<ListPayload>(queryKey) ?? data;
    queryClient.setQueryData<ListPayload>(queryKey, optimistic(previous));

    if (!online) {
      enqueueOfflineMutation(offlineMutation);
      setPendingCount(readOfflineQueue(data.list.share_slug).length);
      return;
    }

    try {
      await remote();
      await refetch();
    } catch (error) {
      if (isNetworkLikeError(error)) {
        enqueueOfflineMutation(offlineMutation);
        setPendingCount(readOfflineQueue(data.list.share_slug).length);
        return;
      }

      queryClient.setQueryData(queryKey, previous);
      throw error;
    }
  }

  async function handleAddItem(name: string) {
    const normalized = normalizeProductName(name);
    if (!normalized) {
      return;
    }

    const activeDuplicate = [...activeItems, ...cartItems].find(
      (item) => item.normalized_name === normalized,
    );

    if (activeDuplicate) {
      setNotice(t.alreadyListed);
      return;
    }

    const itemId = crypto.randomUUID();
    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();
    const sortIndex =
      Math.max(0, ...data.items.map((item) => item.sort_index)) + 1;

    await runQueuedMutation(
      (current) =>
        applyOptimisticAdd(current, {
          itemId,
          name,
          sortIndex,
          viewerId: data.viewer.id,
          mutationId,
          deviceId,
          queued: !online,
        }),
      () =>
        addListItem({
          listId: data.list.id,
          itemId,
          name,
          sortIndex,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "add",
        listId: data.list.id,
        itemId,
        name,
        sortIndex,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  async function handleRenameItem(itemId: string, name: string) {
    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();

    await runQueuedMutation(
      (current) =>
        applyOptimisticItemChange(current, itemId, (item) => ({
          ...item,
          name,
          normalized_name: normalizeProductName(name),
          _optimistic: true,
          _queued: !online,
        })),
      () =>
        updateListItemName({
          itemId,
          name,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "updateName",
        itemId,
        name,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  async function handleArchiveItem(itemId: string) {
    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();

    await runQueuedMutation(
      (current) =>
        applyOptimisticItemChange(current, itemId, (item) => ({
          ...item,
          status: "archived",
          archived_at: new Date().toISOString(),
          _optimistic: true,
          _queued: !online,
        })),
      () =>
        archiveListItem({
          itemId,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "archive",
        itemId,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  async function handleMarkInCart(itemId: string) {
    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();

    await runQueuedMutation(
      (current) =>
        applyOptimisticItemChange(current, itemId, (item) => ({
          ...item,
          status: "in_cart",
          archived_at: null,
          updated_at: new Date().toISOString(),
          _optimistic: true,
          _queued: !online,
        })),
      () =>
        markItemInCart({
          itemId,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "markInCart",
        itemId,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  async function handleItemToggle(itemId: string) {
    const item = data.items.find((entry) => entry.id === itemId);
    if (!item) {
      return;
    }

    if (item.status === "archived" || item.status === "in_cart") {
      await handleRestoreItem(item);
      return;
    }

    if (shoppingMode) {
      await handleMarkInCart(item.id);
      return;
    }

    await handleArchiveItem(item.id);
  }

  async function handleRestoreItem(itemOrId: string | ListItemRecord) {
    const item = typeof itemOrId === "string"
      ? data.items.find((entry) => entry.id === itemOrId)
      : itemOrId;

    if (!item) {
      return;
    }

    const duplicateActive = [...activeItems, ...cartItems].find(
      (entry) =>
        entry.id !== item.id &&
        entry.normalized_name === normalizeProductName(item.name),
    );

    if (duplicateActive) {
      setNotice(t.alreadyListed);
      return;
    }

    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();
    const sortIndex =
      Math.max(0, ...data.items.map((entry) => entry.sort_index)) + 1;

    await runQueuedMutation(
      (current) =>
        applyOptimisticItemChange(current, item.id, (entry) => ({
          ...entry,
          status: "active",
          archived_at: null,
          sort_index: sortIndex,
          // An item archived by "amount -> 0" has to come back off zero.
          amount: Math.max(entry.amount ?? 1, 1),
          _optimistic: true,
          _queued: !online,
        })),
      () =>
        restoreArchivedItem({
          itemId: item.id,
          sortIndex,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "restore",
        itemId: item.id,
        sortIndex,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  function requestDeleteItem(itemId: string) {
    const item = data.items.find((current) => current.id === itemId);
    if (item) setItemToDelete({ id: item.id, name: item.name });
  }

  async function handleDeleteItem(itemId: string) {
    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();

    await runQueuedMutation(
      (current) => applyOptimisticItemChange(current, itemId, () => null),
      () =>
        deleteListItem({
          itemId,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "delete",
        itemId,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  async function handleCopyLink() {
    await navigator.clipboard.writeText(
      `${window.location.origin}/lists/${data.list.share_slug}`,
    );
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function handleLocaleToggle() {
    const nextLocale = locale === "en" ? "he" : "en";
    await updateProfileLocale(nextLocale);
    queryClient.setQueryData<ListPayload>(queryKey, {
      ...data,
      profile: data.profile ? { ...data.profile, locale: nextLocale } : data.profile,
    });
  }

  async function handleRenameList() {
    const nextTitle = titleDraft.trim();
    setTitleEditing(false);

    if (!nextTitle || nextTitle === data.list.title) {
      return;
    }

    const previous = queryClient.getQueryData<ListPayload>(queryKey) ?? data;
    queryClient.setQueryData<ListPayload>(queryKey, {
      ...previous,
      list: { ...previous.list, title: nextTitle },
    });

    try {
      await renameList(data.list.id, nextTitle);
      await refetch();
    } catch (error) {
      queryClient.setQueryData(queryKey, previous);
      setNotice(error instanceof Error ? error.message : "Unable to rename list");
    }
  }

  async function handlePickCategory(itemId: string, category: string | null) {
    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();

    await runQueuedMutation(
      (current) =>
        applyOptimisticItemChange(current, itemId, (item) => ({
          ...item,
          category,
          category_source: category === null ? null : "manual",
          _optimistic: true,
          _queued: !online,
        })),
      () =>
        setItemCategory({
          itemId,
          category,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "setCategory",
        itemId,
        category,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  async function handleSetTags(itemId: string, tagIds: string[]) {
    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();

    await runQueuedMutation(
      (current) =>
        applyOptimisticItemChange(current, itemId, (item) => ({
          ...item,
          tag_ids: tagIds,
          _optimistic: true,
          _queued: !online,
        })),
      () =>
        setItemTags({
          itemId,
          tagIds,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "setTags",
        itemId,
        tagIds,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  /**
   * Amount and status are coupled: 0 means bought. The optimistic reducer here
   * has to mirror set_list_item_amount_with_session or the row will jump
   * between sections on the next poll.
   */
  async function handleSetAmount(itemId: string, amount: number) {
    const item = data.items.find((entry) => entry.id === itemId);
    if (!item || amount < 0) {
      return;
    }

    const isReviving = amount > 0 && item.status === "archived";

    if (isReviving) {
      const duplicateActive = [...activeItems, ...cartItems].find(
        (entry) =>
          entry.id !== item.id &&
          entry.normalized_name === normalizeProductName(item.name),
      );

      if (duplicateActive) {
        setNotice(t.alreadyListed);
        return;
      }
    }

    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();
    const sortIndex = Math.max(0, ...data.items.map((entry) => entry.sort_index)) + 1;

    await runQueuedMutation(
      (current) =>
        applyOptimisticItemChange(current, itemId, (entry) => ({
          ...entry,
          amount,
          status: amount === 0 ? "archived" : isReviving ? "active" : entry.status,
          archived_at:
            amount === 0
              ? new Date().toISOString()
              : isReviving
              ? null
              : entry.archived_at,
          sort_index: isReviving ? sortIndex : entry.sort_index,
          _optimistic: true,
          _queued: !online,
        })),
      () =>
        setItemAmount({
          itemId,
          amount,
          sortIndex,
          deviceId,
          mutationId,
        }),
      {
        id: crypto.randomUUID(),
        shareSlug: data.list.share_slug,
        kind: "setAmount",
        itemId,
        amount,
        sortIndex,
        deviceId,
        mutationId,
        createdAt: new Date().toISOString(),
      },
    );
  }

  function mergeCategories(
    existing: ListCategoryRecord[],
    created: ListCategoryRecord[],
  ) {
    const byId = new Map(existing.map((category) => [category.id, category]));
    for (const category of created) {
      byId.set(category.id, category);
    }
    return Array.from(byId.values()).sort((left, right) => left.sort_index - right.sort_index);
  }

  async function handleClassify(params: {
    allowNewCategories: boolean;
    scope: "all" | "uncategorized";
  }) {
    if (!online || busyClassify) {
      return;
    }

    setBusyClassify(true);
    setNotice(null);

    try {
      const result = await classifyListItems(data.list.share_slug, params);
      queryClient.setQueryData<ListPayload>(queryKey, (current) => {
        const base = current ?? data;
        const itemsById = new Map(result.updated.map((item) => [item.id, item]));
        const categories = mergeCategories(base.categories ?? [], result.createdCategories);

        return {
          ...base,
          categories,
          items: base.items.map((item) => {
            // Server rows come straight off list_items and carry no tag_ids.
            const next = itemsById.get(item.id);
            return next ? { ...next, tag_ids: item.tag_ids ?? [] } : item;
          }),
        };
      });
    } catch (error) {
      console.error("[classify] client error:", error);
      const detail = error instanceof Error ? error.message : String(error);
      setNotice(`${t.classifyError}: ${detail}`);
      throw error instanceof Error ? error : new Error(detail);
    } finally {
      setBusyClassify(false);
    }
  }

  async function handleReorderCategories(categoryIds: string[]) {
    const previous = queryClient.getQueryData<ListPayload>(queryKey) ?? data;
    const orderMap = new Map(categoryIds.map((id, index) => [id, index]));
    queryClient.setQueryData<ListPayload>(queryKey, {
      ...previous,
      categories: [...previous.categories]
        .map((category) => ({
          ...category,
          sort_index: orderMap.get(category.id) ?? category.sort_index,
        }))
        .sort((left, right) => left.sort_index - right.sort_index),
    });
    try {
      await reorderListCategories(data.list.id, categoryIds);
    } catch (error) {
      queryClient.setQueryData(queryKey, previous);
      throw error instanceof Error ? error : new Error(t.categoryError);
    }
  }

  async function handleStartShopping() {
    if (shoppingMode || busyShopping !== null) {
      return;
    }

    setBusyShopping("start");
    try {
      await runQueuedMutation(
        (current) => ({
          ...current,
          list: { ...current.list, shopping_mode_enabled: true },
        }),
        () => startShopping(data.list.id),
        {
          id: crypto.randomUUID(),
          shareSlug: data.list.share_slug,
          kind: "startShopping",
          listId: data.list.id,
          createdAt: new Date().toISOString(),
        },
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.bulkError);
    } finally {
      setBusyShopping(null);
    }
  }

  async function handleFinishShopping() {
    if ((!shoppingMode && cartItems.length === 0) || busyShopping !== null) {
      return;
    }

    if (!window.confirm(t.finishShoppingConfirm)) {
      return;
    }

    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();

    setBusyShopping("finish");
    try {
      await runQueuedMutation(
        (current) => {
          const archivedAt = new Date().toISOString();
          return {
            ...current,
            list: { ...current.list, shopping_mode_enabled: false },
            items: current.items.map((item) =>
              item.status === "in_cart" && item.deleted_at == null
                ? {
                    ...item,
                    status: "archived",
                    archived_at: archivedAt,
                    _optimistic: true,
                    _queued: !online,
                  }
                : item,
            ),
          };
        },
        () =>
          finishShopping({
            listId: data.list.id,
            deviceId,
            mutationId,
          }),
        {
          id: crypto.randomUUID(),
          shareSlug: data.list.share_slug,
          kind: "finishShopping",
          listId: data.list.id,
          deviceId,
          mutationId,
          createdAt: new Date().toISOString(),
        },
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.bulkError);
    } finally {
      setBusyShopping(null);
    }
  }

  async function handleMarkAllBought() {
    if (busyBulk !== null) {
      return;
    }

    if (activeItems.length === 0) {
      setNotice(t.bulkArchiveEmpty);
      return;
    }

    if (!window.confirm(t.bulkArchiveConfirm)) {
      return;
    }

    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();
    const previous = queryClient.getQueryData<ListPayload>(queryKey) ?? data;
    const archivedAt = new Date().toISOString();

    queryClient.setQueryData<ListPayload>(queryKey, {
      ...previous,
      items: previous.items.map((item) =>
        item.status === "active" && item.deleted_at == null
          ? { ...item, status: "archived", archived_at: archivedAt, _optimistic: true }
          : item,
      ),
    });

    setBusyBulk("archive");
    try {
      await bulkArchiveActiveItems({
        listId: data.list.id,
        deviceId,
        mutationId,
      });
      await refetch();
      setNotice(t.bulkArchiveDone);
    } catch (error) {
      queryClient.setQueryData(queryKey, previous);
      setNotice(error instanceof Error ? error.message : t.bulkError);
    } finally {
      setBusyBulk(null);
    }
  }

  async function handleMarkAllNotBought() {
    if (busyBulk !== null) {
      return;
    }

    if (archivedItems.length === 0) {
      setNotice(t.bulkRestoreEmpty);
      return;
    }

    if (!window.confirm(t.bulkRestoreConfirm)) {
      return;
    }

    const mutationId = crypto.randomUUID();
    const deviceId = getDeviceId();
    const previous = queryClient.getQueryData<ListPayload>(queryKey) ?? data;
    const baseSort = Math.max(0, ...previous.items.map((item) => item.sort_index));
    let offset = 0;

    queryClient.setQueryData<ListPayload>(queryKey, {
      ...previous,
      items: previous.items.map((item) => {
        if (item.status !== "archived" || item.deleted_at != null) {
          return item;
        }

        offset += 1;
        return {
          ...item,
          status: "active",
          archived_at: null,
          sort_index: baseSort + offset,
          amount: Math.max(item.amount ?? 1, 1),
          _optimistic: true,
        };
      }),
    });

    setBusyBulk("restore");
    try {
      await bulkRestoreArchivedItems({
        listId: data.list.id,
        deviceId,
        mutationId,
      });
      await refetch();
      setNotice(t.bulkRestoreDone);
    } catch (error) {
      queryClient.setQueryData(queryKey, previous);
      setNotice(error instanceof Error ? error.message : t.bulkError);
    } finally {
      setBusyBulk(null);
    }
  }

  async function handleClearCategories() {
    if (busyBulk !== null) {
      return;
    }

    if (aiCategorizedCount === 0) {
      setNotice(t.clearCategoriesEmpty);
      return;
    }

    if (!window.confirm(t.clearCategoriesConfirm)) {
      return;
    }

    const previous = queryClient.getQueryData<ListPayload>(queryKey) ?? data;
    queryClient.setQueryData<ListPayload>(queryKey, {
      ...previous,
      items: previous.items.map((item) =>
        item.deleted_at == null &&
        item.category != null &&
        item.category_source === "ai"
          ? {
              ...item,
              category: null,
              category_source: null,
              _optimistic: true,
            }
          : item,
      ),
    });

    setBusyBulk("clear");
    try {
      await clearListItemCategories(data.list.share_slug);
      await refetch();
      setNotice(t.clearCategoriesDone);
    } catch (error) {
      queryClient.setQueryData(queryKey, previous);
      setNotice(error instanceof Error ? error.message : t.bulkError);
    } finally {
      setBusyBulk(null);
    }
  }

  async function handleCreateCategory(label: string, color: string) {
    if (busyCreateCategory) return;
    setBusyCreateCategory(true);
    try {
      await createListCategory(data.list.id, {
        label,
        color: color || DEFAULT_CUSTOM_CATEGORY_COLOR,
      });
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.categoryError);
    } finally {
      setBusyCreateCategory(false);
    }
  }

  async function handleRenameCategory(
    categoryId: string,
    updates: { label?: string; color?: string },
  ) {
    if (busyCategoryId !== null) return;
    setBusyCategoryId(categoryId);
    try {
      await renameListCategory(data.list.id, categoryId, updates);
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.categoryError);
    } finally {
      setBusyCategoryId(null);
    }
  }

  async function handleDeleteCategory(categoryId: string) {
    if (busyCategoryId !== null) return;
    setBusyCategoryId(categoryId);
    try {
      await deleteListCategory(data.list.id, categoryId);
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.categoryError);
    } finally {
      setBusyCategoryId(null);
    }
  }

  async function handleCreateTag(label: string, icon: string) {
    if (busyCreateTag) return;
    setBusyCreateTag(true);
    try {
      await createListTag(data.list.id, {
        label,
        icon: icon || DEFAULT_TAG_ICON,
      });
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.tagError);
    } finally {
      setBusyCreateTag(false);
    }
  }

  async function handleRenameTag(
    tagId: string,
    updates: { label?: string; icon?: string },
  ) {
    if (busyTagId !== null) return;
    setBusyTagId(tagId);
    try {
      await renameListTag(data.list.id, tagId, updates);
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.tagError);
    } finally {
      setBusyTagId(null);
    }
  }

  async function handleDeleteTag(tagId: string) {
    if (busyTagId !== null) return;
    setBusyTagId(tagId);
    try {
      await deleteListTag(data.list.id, tagId);
      setTagFilter((current) => current.filter((id) => id !== tagId));
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.tagError);
    } finally {
      setBusyTagId(null);
    }
  }

  async function handleReorderTags(tagIds: string[]) {
    const previous = queryClient.getQueryData<ListPayload>(queryKey) ?? data;
    const orderMap = new Map(tagIds.map((id, index) => [id, index]));
    queryClient.setQueryData<ListPayload>(queryKey, {
      ...previous,
      tags: [...(previous.tags ?? [])]
        .map((tag) => ({
          ...tag,
          sort_index: orderMap.get(tag.id) ?? tag.sort_index,
        }))
        .sort((left, right) => left.sort_index - right.sort_index),
    });
    try {
      await reorderListTags(data.list.id, tagIds);
    } catch (error) {
      queryClient.setQueryData(queryKey, previous);
      throw error instanceof Error ? error : new Error(t.tagError);
    }
  }

  function handleSortModeChange(next: SortMode) {
    setSortMode(next);
    window.localStorage.setItem(sortStorageKey, next);
  }

  return (
    <div dir={getDirection(locale)} className="page-shell">
      <div
        className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 py-5 sm:px-8"
        style={{ paddingBottom: "calc(8rem + env(safe-area-inset-bottom))" }}
      >
        <main className="w-full">
          <section className="paper-panel p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
              <div className="flex items-center gap-2 sm:order-2">
                <Link href="/" className="icon-button" aria-label={t.back}>
                  <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                </Link>
                <button type="button" className="icon-button" onClick={handleLocaleToggle}>
                  {locale === "en" ? "עב" : "EN"}
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onPointerEnter={() => void import("@/components/lists/settings-sheet")}
                  onClick={() => setSettingsOpen(true)}
                  aria-label={t.settings}
                >
                  <Settings className="h-4 w-4" />
                </button>
                <button type="button" className="btn-secondary" onClick={handleCopyLink}>
                  <Copy className="h-4 w-4" />
                  {copied ? t.copied : t.shareList}
                </button>
                {!shoppingMode ? (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void handleStartShopping()}
                    disabled={busyShopping === "start"}
                  >
                    {t.startShopping}
                  </button>
                ) : null}
              </div>

              <div className="min-w-0 sm:order-1 sm:flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="eyebrow">{t.appName}</span>
                  <span className="rounded-full bg-herb/12 px-3 py-1 text-xs font-medium text-herb">
                    {data.list.is_link_sharing_enabled ? t.shareEnabled : "Private"}
                  </span>
                </div>
                {titleEditing ? (
                  <form
                    className="mt-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleRenameList();
                    }}
                  >
                    <input
                      autoFocus
                      value={titleDraft}
                      onChange={(event) => setTitleDraft(event.target.value)}
                      onBlur={() => void handleRenameList()}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          setTitleEditing(false);
                        }
                      }}
                      className="display-title w-full bg-transparent text-4xl break-words outline-none sm:text-5xl"
                    />
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTitleDraft(data.list.title);
                      setTitleEditing(true);
                    }}
                    className="display-title mt-3 w-full break-words text-start text-4xl sm:text-5xl"
                  >
                    {data.list.title}
                  </button>
                )}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              {data.members.slice(0, 3).map((member) => (
                <CollaboratorChip key={member.user_id} member={member} />
              ))}
              {data.members.length > 3 ? (
                <div className="flex h-9 min-w-9 items-center justify-center rounded-full border border-olive/16 bg-paper px-3 text-xs font-medium text-ink">
                  +{data.members.length - 3}
                </div>
              ) : null}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3 text-sm text-ink/62">
              <span className="inline-flex items-center gap-2">
                {online ? (
                  <Signal className="h-4 w-4 text-herb" />
                ) : (
                  <SignalZero className="h-4 w-4 text-tomato" />
                )}
                {online ? t.online : t.offline}
              </span>
              {pendingCount > 0 ? (
                <span className="inline-flex items-center gap-2 text-herb">
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  {pendingCount} {t.pendingSync}
                </span>
              ) : null}
              {isFetching ? (
                <span className="inline-flex items-center gap-2">
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  Syncing
                </span>
              ) : null}
            </div>

            {shoppingMode ? (
              <div className="mt-4 rounded-full border border-herb/22 bg-herb/10 px-4 py-2 text-xs font-medium text-herb">
                {t.shoppingBadge}
              </div>
            ) : null}
          </section>

          <section className="mt-4 space-y-4">
            <div className="flex items-center justify-between px-1">
              <h2 className="section-title">{t.activeItems}</h2>
              <span className="text-sm text-ink/52">{visibleActiveItems.length}</span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <SortToggle value={sortMode} locale={locale} onChange={handleSortModeChange} />
            </div>

            {tags.length > 0 ? (
              <div className="px-1">
                <TagFilterBar
                  tags={tags}
                  selected={activeTagFilter}
                  locale={locale}
                  onChange={setTagFilter}
                />
              </div>
            ) : null}

            {visibleActiveItems.length === 0 ? (
              <div className="paper-panel p-8 text-center text-sm text-ink/64">
                {isFiltering ? t.noItemsForFilter : t.emptyList}
              </div>
            ) : (
              <div className="space-y-3">
                {visibleActiveItems.map((item) => (
                  <ItemRow
                    key={item.id}
                    locale={locale}
                    item={item}
                    customCategories={customCategories}
                    tags={tags}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onRename={handleRenameItem}
                    onArchive={handleItemToggle}
                    onRestore={handleRestoreItem}
                    onDelete={requestDeleteItem}
                    onPickCategory={handlePickCategory}
                    onSetTags={handleSetTags}
                    onSetAmount={handleSetAmount}
                  />
                ))}
              </div>
            )}
          </section>

          {shoppingMode || cartItems.length > 0 ? (
            <section className="mt-6 space-y-3">
              <button
                type="button"
                className="flex w-full items-center justify-between rounded-[26px] border border-olive/14 bg-paper/66 px-5 py-4 text-start"
                onClick={() => setCartOpen((current) => !current)}
              >
                <span className="section-title">{t.cartItems}</span>
                <span className="text-sm text-ink/52">{visibleCartItems.length}</span>
              </button>

              {cartOpen ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    className="btn-primary w-full"
                    onClick={() => void handleFinishShopping()}
                    disabled={busyShopping === "finish"}
                  >
                    {t.finishShopping}
                  </button>
                  {visibleCartItems.map((item) => (
                    <ItemRow
                      key={item.id}
                      locale={locale}
                      item={item}
                      customCategories={customCategories}
                      tags={tags}
                      onOpenSettings={() => setSettingsOpen(true)}
                      onRename={handleRenameItem}
                      onArchive={handleItemToggle}
                      onRestore={handleRestoreItem}
                      onDelete={requestDeleteItem}
                      onPickCategory={handlePickCategory}
                      onSetTags={handleSetTags}
                      onSetAmount={handleSetAmount}
                    />
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="mt-6 space-y-3">
            <button
              type="button"
              className="flex w-full items-center justify-between rounded-[26px] border border-olive/14 bg-paper/66 px-5 py-4 text-start"
              onClick={() => setArchiveOpen((current) => !current)}
            >
              <span className="inline-flex items-center gap-3">
                <Archive className="h-4 w-4 text-olive/70" />
                <span className="section-title">{t.boughtItems}</span>
              </span>
              <span className="text-sm text-ink/52">{visibleArchivedItems.length}</span>
            </button>

            {archiveOpen ? (
              <div className="space-y-3">
                {visibleArchivedItems.length === 0 ? (
                  <div className="paper-panel p-6 text-sm text-ink/64">
                    {isFiltering ? t.noItemsForFilter : t.archivedHint}
                  </div>
                ) : (
                  visibleArchivedItems.map((item) => (
                    <ItemRow
                      key={item.id}
                      locale={locale}
                      item={item}
                      customCategories={customCategories}
                      tags={tags}
                      onOpenSettings={() => setSettingsOpen(true)}
                      onRename={handleRenameItem}
                      onArchive={handleItemToggle}
                      onRestore={handleRestoreItem}
                      onDelete={requestDeleteItem}
                      onPickCategory={handlePickCategory}
                      onSetTags={handleSetTags}
                      onSetAmount={handleSetAmount}
                    />
                  ))
                )}
              </div>
            ) : null}
          </section>

          <div className="mt-6">
            <Composer
              locale={locale}
              archivedItems={archivedItems}
              onSubmit={handleAddItem}
              onRestore={handleRestoreItem}
            />
          </div>

          {notice ? (
            <div className="mt-4 rounded-[22px] border border-tomato/18 bg-tomato/8 px-4 py-3 text-sm text-tomato">
              {notice}
            </div>
          ) : null}
        </main>
      </div>

      {itemToDelete ? (
        <DeleteItemDialog
          locale={locale}
          itemName={itemToDelete.name}
          onClose={() => setItemToDelete(null)}
          onConfirm={() => handleDeleteItem(itemToDelete.id)}
        />
      ) : null}

      {settingsOpen ? (
        <SettingsSheet
          locale={locale}
          online={online}
          hasItems={data.items.length > 0}
          activeCount={activeItems.length}
          archivedCount={archivedItems.length}
          aiCategorizedCount={aiCategorizedCount}
          busyBulk={busyBulk}
          customCategories={customCategories}
          busyCategoryId={busyCategoryId}
          busyCreateCategory={busyCreateCategory}
          tags={tags}
          busyTagId={busyTagId}
          busyCreateTag={busyCreateTag}
          onClose={() => setSettingsOpen(false)}
          onClassify={handleClassify}
          onMarkAllBought={handleMarkAllBought}
          onMarkAllNotBought={handleMarkAllNotBought}
          onClearCategories={handleClearCategories}
          onCreateCategory={handleCreateCategory}
          onRenameCategory={handleRenameCategory}
          onDeleteCategory={handleDeleteCategory}
          onReorderCategories={handleReorderCategories}
          onCreateTag={handleCreateTag}
          onRenameTag={handleRenameTag}
          onDeleteTag={handleDeleteTag}
          onReorderTags={handleReorderTags}
        />
      ) : null}
    </div>
  );
}
