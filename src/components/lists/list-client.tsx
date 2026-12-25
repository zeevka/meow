"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, Copy, Settings } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { CollaboratorChip } from "@/components/lists/collaborator-chip";
import { Composer } from "@/components/lists/composer";
import { DeleteItemDialog } from "@/components/lists/delete-item-dialog";
import { ItemRow } from "@/components/lists/item-row";
import { SortToggle, type SortMode } from "@/components/lists/sort-toggle";
import { SyncStatus } from "@/components/lists/sync-status";
import { TagFilterBar } from "@/components/lists/tag-filter-bar";
import { DEFAULT_CUSTOM_CATEGORY_COLOR } from "@/lib/categories";
import {
  classifyListItems,
  createListCategory,
  createListTag,
  deleteListCategory,
  deleteListTag,
  fetchListPayloadBySlug,
  listQueryKey,
  renameListCategory,
  renameListTag,
  reorderListCategories,
  reorderListTags,
  updateProfileLocale,
} from "@/lib/data/lists";
import { copy, format, getDirection, type AppLocale } from "@/lib/i18n";
import { normalizeProductName } from "@/lib/normalize";
import { getDeviceId } from "@/lib/device-id";
import { syncNow } from "@/lib/sync/clock";
import { EMPTY_SYNC_SNAPSHOT, type SyncEvent } from "@/lib/sync/engine";
import { getListSync } from "@/lib/sync/list-sync";
import { applyOutbox } from "@/lib/sync/outbox";
import { useListRealtime } from "@/lib/sync/realtime";
import { mutationItemId } from "@/lib/sync/reducers";
import { DEFAULT_TAG_ICON } from "@/lib/tag-icons";
import type {
  ListCategoryRecord,
  ListItemRecord,
  ListMutationInput,
  ListPayload,
} from "@/lib/types";

const SettingsSheet = dynamic(
  () => import("@/components/lists/settings-sheet").then((mod) => mod.SettingsSheet),
  { ssr: false },
);

type ListClientProps = {
  initialData: ListPayload;
};

const sortStorageKey = "pantry-sort-mode";

/** How long a just-checked item stays in place before it moves. */
const SETTLE_MS = 900;

const POLL_SHOPPING_MS = 2_000;
const POLL_IDLE_MS = 10_000;

const noopSubscribe = () => () => {};
const emptySyncSnapshot = () => EMPTY_SYNC_SNAPSHOT;

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function snapshotTime(payload: ListPayload | undefined) {
  const time = payload?.fetched_at ? Date.parse(payload.fetched_at) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

function nextSortIndex(items: ListItemRecord[]) {
  return Math.max(0, ...items.map((item) => item.sort_index)) + 1;
}

export function ListClient({ initialData }: ListClientProps) {
  const queryClient = useQueryClient();
  const shareSlug = initialData.list.share_slug;
  const queryKey = useMemo(() => listQueryKey(shareSlug), [shareSlug]);

  // The sync engine lives outside React (one per list, for the whole page
  // lifetime) so changes keep syncing after this screen unmounts.
  const engine = useMemo(
    () => (typeof window === "undefined" ? null : getListSync(shareSlug)),
    [shareSlug],
  );
  const sync = useSyncExternalStore(
    engine?.subscribe ?? noopSubscribe,
    engine?.getSnapshot ?? emptySyncSnapshot,
    emptySyncSnapshot,
  );
  const online = useSyncExternalStore(
    subscribeOnline,
    () => window.navigator.onLine,
    () => true,
  );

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
  const [busyCategoryId, setBusyCategoryId] = useState<string | null>(null);
  const [busyCreateCategory, setBusyCreateCategory] = useState(false);
  const [busyTagId, setBusyTagId] = useState<string | null>(null);
  const [busyCreateTag, setBusyCreateTag] = useState(false);
  const [settling, setSettling] = useState<ReadonlySet<string>>(() => new Set());
  const settleTimers = useRef(new Map<string, number>());
  // Deliberately not persisted: a filter that survives a reload reads as
  // "my items disappeared".
  const [tagFilter, setTagFilter] = useState<string[]>([]);

  /**
   * Writes that do not go through the outbox (settings: categories, tags,
   * AI, language) hold this fence while in flight. A list snapshot whose
   * request started before the write finished may not contain it, so it is
   * discarded instead of briefly undoing the write on screen.
   */
  const fenceRef = useRef({ inflight: 0, releasedAt: 0 });
  const shoppingModeRef = useRef(initialData.list.shopping_mode_enabled);

  const { data: cached, refetch, isError: readFailing } = useQuery({
    queryKey,
    initialData,
    // The server-rendered snapshot counts as stale: fetch right after mount,
    // and let a newer cached copy (IndexedDB) win over it, see `server`.
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      const requestedAt = syncNow();
      const payload = await fetchListPayloadBySlug(shareSlug, signal);
      engine?.notifyHealthyRead();

      const fence = fenceRef.current;
      if (fence.inflight > 0 || requestedAt <= fence.releasedAt) {
        const current = queryClient.getQueryData<ListPayload>(queryKey);
        if (current) {
          return current;
        }
      }

      return { ...payload, _requestedAt: requestedAt };
    },
    refetchInterval: () => (shoppingModeRef.current ? POLL_SHOPPING_MS : POLL_IDLE_MS),
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  // Newest server snapshot available: what the server rendered for this
  // visit, or what this device fetched/cached, whichever was read later.
  const server = useMemo(() => {
    if (!cached || cached === initialData) {
      return cached ?? initialData;
    }
    return snapshotTime(cached) >= snapshotTime(initialData) ? cached : initialData;
  }, [cached, initialData]);

  // What the user sees: the server snapshot plus every change of theirs it
  // does not contain yet. A slow or stale response can therefore never
  // flip an item back, whatever order responses arrive in.
  const data = useMemo(
    () => applyOutbox(server, sync.entries, { stalled: sync.stalled || !online }),
    [server, sync.entries, sync.stalled, online],
  );

  // Only snapshots this device requested carry `_requestedAt`, so only they
  // can retire acknowledged changes. That stays valid when the server render
  // is newer than the cached copy: it was read even later.
  useEffect(() => {
    if (cached) {
      engine?.prune(cached);
    }
  }, [engine, cached]);

  const locale: AppLocale = data.profile?.locale === "he" ? "he" : "en";
  const t = copy[locale];
  const shoppingMode = data.list.shopping_mode_enabled;
  const customCategories = data.categories ?? [];
  const tags = useMemo(() => data.tags ?? [], [data.tags]);

  useEffect(() => {
    shoppingModeRef.current = shoppingMode;
  }, [shoppingMode]);

  const refreshSoon = useCallback(() => {
    void refetch();
  }, [refetch]);

  useListRealtime(data.list.id, refreshSoon);

  const onSyncEvent = useEffectEvent((event: SyncEvent) => {
    if (event.type === "settled-elsewhere") {
      refreshSoon();
      return;
    }

    if (event.type === "confirmed") {
      if (event.drained) {
        // Everything is on the server: one fresh read replaces the local
        // copies of those changes with the real thing.
        refreshSoon();
      }
      return;
    }

    const itemId = mutationItemId(event.mutation);
    // The change is already undone on screen, so the item may only be in
    // the server copy now (a refused delete) or nowhere yet (a refused add).
    const name =
      (itemId &&
        (data.items.find((item) => item.id === itemId)?.name ??
          server.items.find((item) => item.id === itemId)?.name)) ||
      (event.mutation.kind === "add" ? event.mutation.name : null);
    setNotice(
      name
        ? format(t.syncRejectedItem, { name, reason: event.message })
        : format(t.syncRejected, { reason: event.message }),
    );
    refreshSoon();
  });

  useEffect(() => {
    if (!engine) {
      return;
    }
    return engine.onEvent((event) => onSyncEvent(event));
  }, [engine]);

  useEffect(() => {
    const timers = settleTimers.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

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
  const liveItems = data.items.filter(
    (item) => item.status === "active" || item.status === "in_cart",
  );
  const cartItems = data.items
    .filter((item) => item.status === "in_cart" && !settling.has(item.id))
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at));
  const displayItems = useMemo(() => {
    // Items checked a moment ago stay in place (shown checked) until they settle.
    const toBuy = data.items.filter(
      (item) => item.status === "active" || settling.has(item.id),
    );

    if (sortMode === "time") {
      return toBuy.sort((left, right) => left.sort_index - right.sort_index);
    }

    const categoryOrder = new Map(
      (data.categories ?? []).map((category, index) => [category.id, index]),
    );

    return toBuy.sort((left, right) => {
      const leftRank =
        left.category == null ? Number.POSITIVE_INFINITY : (categoryOrder.get(left.category) ?? Number.POSITIVE_INFINITY);
      const rightRank =
        right.category == null ? Number.POSITIVE_INFINITY : (categoryOrder.get(right.category) ?? Number.POSITIVE_INFINITY);

      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }

      return left.sort_index - right.sort_index;
    });
  }, [data.items, data.categories, settling, sortMode]);
  const archivedItems = data.items
    .filter((item) => item.status === "archived" && !settling.has(item.id))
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

  // -----------------------------------------------------------------------
  // Item changes: all go through the outbox. They apply on screen at once,
  // are saved on the device, and are sent in order with automatic retries.
  // -----------------------------------------------------------------------

  function enqueue(input: ListMutationInput) {
    setNotice(null);
    engine?.enqueue(input);
  }

  function settle(itemId: string) {
    setSettling((current) => new Set(current).add(itemId));
    const timers = settleTimers.current;
    window.clearTimeout(timers.get(itemId));
    timers.set(
      itemId,
      window.setTimeout(() => {
        timers.delete(itemId);
        setSettling((current) => {
          if (!current.has(itemId)) {
            return current;
          }
          const next = new Set(current);
          next.delete(itemId);
          return next;
        });
      }, SETTLE_MS),
    );
  }

  function unsettle(itemId: string) {
    const timers = settleTimers.current;
    window.clearTimeout(timers.get(itemId));
    timers.delete(itemId);
    setSettling((current) => {
      if (!current.has(itemId)) {
        return current;
      }
      const next = new Set(current);
      next.delete(itemId);
      return next;
    });
  }

  function handleAddItem(name: string) {
    const normalized = normalizeProductName(name);
    if (!normalized) {
      return;
    }

    if (liveItems.some((item) => item.normalized_name === normalized)) {
      setNotice(t.alreadyListed);
      return;
    }

    enqueue({
      kind: "add",
      listId: data.list.id,
      itemId: crypto.randomUUID(),
      name: name.trim(),
      sortIndex: nextSortIndex(data.items),
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function handleRenameItem(itemId: string, name: string) {
    const item = data.items.find((entry) => entry.id === itemId);
    const nextName = name.trim();
    if (!item || !nextName || nextName === item.name) {
      return;
    }

    enqueue({
      kind: "updateName",
      itemId,
      name: nextName,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function handleItemToggle(itemId: string) {
    const item = data.items.find((entry) => entry.id === itemId);
    if (!item) {
      return;
    }

    if (item.status === "archived" || item.status === "in_cart") {
      handleRestoreItem(item);
      return;
    }

    settle(item.id);
    enqueue({
      kind: shoppingMode ? "markInCart" : "archive",
      itemId: item.id,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function handleRestoreItem(itemOrId: string | ListItemRecord) {
    const item =
      typeof itemOrId === "string"
        ? data.items.find((entry) => entry.id === itemOrId)
        : data.items.find((entry) => entry.id === itemOrId.id) ?? itemOrId;

    if (!item) {
      return;
    }

    const duplicateActive = liveItems.find(
      (entry) =>
        entry.id !== item.id &&
        entry.normalized_name === normalizeProductName(item.name),
    );

    if (duplicateActive) {
      setNotice(t.alreadyListed);
      return;
    }

    // Undoing a check within the settle window puts the item back exactly
    // where it was; restoring from Cart/Bought adds it to the end.
    const undoInPlace = settling.has(item.id);
    unsettle(item.id);

    enqueue({
      kind: "restore",
      itemId: item.id,
      sortIndex: undoInPlace ? item.sort_index : nextSortIndex(data.items),
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function requestDeleteItem(itemId: string) {
    const item = data.items.find((current) => current.id === itemId);
    if (item) setItemToDelete({ id: item.id, name: item.name });
  }

  async function handleDeleteItem(itemId: string) {
    unsettle(itemId);
    enqueue({
      kind: "delete",
      itemId,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function handlePickCategory(itemId: string, category: string | null) {
    enqueue({
      kind: "setCategory",
      itemId,
      category,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function handleSetTags(itemId: string, tagIds: string[]) {
    enqueue({
      kind: "setTags",
      itemId,
      tagIds,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  /**
   * Amount and status are coupled: 0 means bought. The reducer for
   * "setAmount" mirrors set_list_item_amount_with_session exactly.
   */
  function handleSetAmount(itemId: string, amount: number) {
    const item = data.items.find((entry) => entry.id === itemId);
    if (!item || amount < 0) {
      return;
    }

    const isReviving = amount > 0 && item.status === "archived";

    if (isReviving) {
      const duplicateActive = liveItems.find(
        (entry) =>
          entry.id !== item.id &&
          entry.normalized_name === normalizeProductName(item.name),
      );

      if (duplicateActive) {
        setNotice(t.alreadyListed);
        return;
      }
    }

    enqueue({
      kind: "setAmount",
      itemId,
      amount,
      sortIndex: nextSortIndex(data.items),
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function handleStartShopping() {
    if (shoppingMode) {
      return;
    }

    enqueue({ kind: "startShopping", listId: data.list.id });
  }

  function handleFinishShopping() {
    if (!shoppingMode && cartItems.length === 0) {
      return;
    }

    if (!window.confirm(t.finishShoppingConfirm)) {
      return;
    }

    enqueue({
      kind: "finishShopping",
      listId: data.list.id,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
  }

  function handleMarkAllBought() {
    if (activeItems.length === 0) {
      setNotice(t.bulkArchiveEmpty);
      return;
    }

    if (!window.confirm(t.bulkArchiveConfirm)) {
      return;
    }

    enqueue({
      kind: "archiveAll",
      listId: data.list.id,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
    setNotice(t.bulkArchiveDone);
  }

  function handleMarkAllNotBought() {
    if (archivedItems.length === 0) {
      setNotice(t.bulkRestoreEmpty);
      return;
    }

    if (!window.confirm(t.bulkRestoreConfirm)) {
      return;
    }

    enqueue({
      kind: "restoreAll",
      listId: data.list.id,
      deviceId: getDeviceId(),
      mutationId: crypto.randomUUID(),
    });
    setNotice(t.bulkRestoreDone);
  }

  function handleClearCategories() {
    if (aiCategorizedCount === 0) {
      setNotice(t.clearCategoriesEmpty);
      return;
    }

    if (!window.confirm(t.clearCategoriesConfirm)) {
      return;
    }

    enqueue({ kind: "clearAiCategories" });
    setNotice(t.clearCategoriesDone);
  }

  function handleRenameList() {
    const nextTitle = titleDraft.trim();
    setTitleEditing(false);

    if (!nextTitle || nextTitle === data.list.title) {
      return;
    }

    enqueue({ kind: "renameList", listId: data.list.id, title: nextTitle });
  }

  // -----------------------------------------------------------------------
  // Settings writes (online only, not queued). They are fenced so a list
  // read that was already in flight cannot briefly undo them.
  // -----------------------------------------------------------------------

  async function runFenced<T>(
    write: () => Promise<T>,
    optimistic?: (current: ListPayload) => ListPayload,
  ): Promise<T> {
    const fence = fenceRef.current;
    fence.inflight += 1;

    try {
      if (optimistic) {
        await queryClient.cancelQueries({ queryKey });
        queryClient.setQueryData<ListPayload>(queryKey, (current) =>
          optimistic(current ?? server),
        );
      }

      return await write();
    } finally {
      fence.inflight -= 1;
      fence.releasedAt = syncNow();
      // Success or failure, the next read is the source of truth again.
      void refetch();
    }
  }

  async function handleLocaleToggle() {
    const nextLocale = locale === "en" ? "he" : "en";

    try {
      await runFenced(
        () => updateProfileLocale(nextLocale),
        (current) => ({
          ...current,
          profile: current.profile ? { ...current.profile, locale: nextLocale } : current.profile,
        }),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.bulkError);
    }
  }

  async function handleCopyLink() {
    await navigator.clipboard.writeText(
      `${window.location.origin}/lists/${data.list.share_slug}`,
    );
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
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
      await runFenced(async () => {
        const result = await classifyListItems(data.list.share_slug, params);
        queryClient.setQueryData<ListPayload>(queryKey, (current) => {
          const base = current ?? server;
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
    const orderMap = new Map(categoryIds.map((id, index) => [id, index]));
    try {
      await runFenced(
        () => reorderListCategories(data.list.id, categoryIds),
        (current) => ({
          ...current,
          categories: [...current.categories]
            .map((category) => ({
              ...category,
              sort_index: orderMap.get(category.id) ?? category.sort_index,
            }))
            .sort((left, right) => left.sort_index - right.sort_index),
        }),
      );
    } catch (error) {
      throw error instanceof Error ? error : new Error(t.categoryError);
    }
  }

  async function handleCreateCategory(label: string, color: string) {
    if (busyCreateCategory) return;
    setBusyCreateCategory(true);
    try {
      await runFenced(() =>
        createListCategory(data.list.id, {
          label,
          color: color || DEFAULT_CUSTOM_CATEGORY_COLOR,
        }),
      );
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
      await runFenced(() => renameListCategory(data.list.id, categoryId, updates));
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
      await runFenced(() => deleteListCategory(data.list.id, categoryId));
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
      await runFenced(() =>
        createListTag(data.list.id, {
          label,
          icon: icon || DEFAULT_TAG_ICON,
        }),
      );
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
      await runFenced(() => renameListTag(data.list.id, tagId, updates));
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
      await runFenced(() => deleteListTag(data.list.id, tagId));
      setTagFilter((current) => current.filter((id) => id !== tagId));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t.tagError);
    } finally {
      setBusyTagId(null);
    }
  }

  async function handleReorderTags(tagIds: string[]) {
    const orderMap = new Map(tagIds.map((id, index) => [id, index]));
    try {
      await runFenced(
        () => reorderListTags(data.list.id, tagIds),
        (current) => ({
          ...current,
          tags: [...(current.tags ?? [])]
            .map((tag) => ({
              ...tag,
              sort_index: orderMap.get(tag.id) ?? tag.sort_index,
            }))
            .sort((left, right) => left.sort_index - right.sort_index),
        }),
      );
    } catch (error) {
      throw error instanceof Error ? error : new Error(t.tagError);
    }
  }

  function handleSortModeChange(next: SortMode) {
    setSortMode(next);
    window.localStorage.setItem(sortStorageKey, next);
  }

  function renderItem(item: ListItemRecord) {
    return (
      <ItemRow
        key={item.id}
        locale={locale}
        item={item}
        customCategories={customCategories}
        tags={tags}
        justChecked={settling.has(item.id) && item.status !== "active"}
        onOpenSettings={() => setSettingsOpen(true)}
        onRename={handleRenameItem}
        onArchive={handleItemToggle}
        onRestore={handleRestoreItem}
        onDelete={requestDeleteItem}
        onPickCategory={handlePickCategory}
        onSetTags={handleSetTags}
        onSetAmount={handleSetAmount}
      />
    );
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
                <button type="button" className="icon-button" onClick={() => void handleLocaleToggle()}>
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
                    onClick={handleStartShopping}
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
                      handleRenameList();
                    }}
                  >
                    <input
                      autoFocus
                      value={titleDraft}
                      onChange={(event) => setTitleDraft(event.target.value)}
                      onBlur={() => handleRenameList()}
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
              <SyncStatus
                locale={locale}
                online={online}
                sync={sync}
                readFailing={readFailing}
                shareSlug={shareSlug}
              />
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
              <span className="text-sm text-ink/52">
                {visibleActiveItems.filter((item) => item.status === "active").length}
              </span>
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
              <div className="space-y-3">{visibleActiveItems.map(renderItem)}</div>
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
                    onClick={handleFinishShopping}
                  >
                    {t.finishShopping}
                  </button>
                  {visibleCartItems.map(renderItem)}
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
                  visibleArchivedItems.map(renderItem)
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
          busyBulk={null}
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
