import type { ApiErrorKind } from "@/lib/http";
import { applyMutation, mutationItemId } from "@/lib/sync/reducers";
import type { ListMutation, ListPayload, OfflineMutation } from "@/lib/types";

/**
 * One change the user made on this device, from the moment they made it
 * until the server's data provably contains it.
 *
 *   pending    not acknowledged by the server yet (being sent, or waiting
 *              to be retried)
 *   confirmed  acknowledged; kept only until a snapshot that was requested
 *              after the acknowledgement arrives, so the UI never falls back
 *              to an older snapshot in between
 */
export type OutboxEntry = {
  mutation: ListMutation;
  state: "pending" | "confirmed";
  attempts: number;
  /** Failed attempts that happened while reads were working (poison detection). */
  strikes: number;
  confirmedAt: number | null;
  lastError: string | null;
  errorKind: ApiErrorKind | null;
};

const OUTBOX_PREFIX = "pantry-paper-outbox:";
/** The pre-outbox queue format: a bare OfflineMutation[] per list. */
const LEGACY_PREFIX = "pantry-paper-queue:";

export function outboxStorageKey(shareSlug: string) {
  return `${OUTBOX_PREFIX}${shareSlug}`;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function normalizeEntry(raw: unknown): OutboxEntry | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const entry = raw as Partial<OutboxEntry>;
  const mutation = entry.mutation as ListMutation | undefined;
  if (!mutation || typeof mutation !== "object" || typeof mutation.id !== "string" || typeof mutation.kind !== "string") {
    return null;
  }

  return {
    mutation,
    state: entry.state === "confirmed" ? "confirmed" : "pending",
    attempts: typeof entry.attempts === "number" ? entry.attempts : 0,
    strikes: typeof entry.strikes === "number" ? entry.strikes : 0,
    confirmedAt: typeof entry.confirmedAt === "number" ? entry.confirmedAt : null,
    lastError: typeof entry.lastError === "string" ? entry.lastError : null,
    errorKind: entry.errorKind ?? null,
  };
}

export function pendingEntry(mutation: ListMutation): OutboxEntry {
  return {
    mutation,
    state: "pending",
    attempts: 0,
    strikes: 0,
    confirmedAt: null,
    lastError: null,
    errorKind: null,
  };
}

/**
 * Reads the outbox for a list; null when storage is unavailable or
 * unreadable. Changes queued by the previous version of the app (legacy
 * key) are adopted as pending entries so nothing queued before an update is
 * lost.
 */
export function readOutbox(shareSlug: string): OutboxEntry[] | null {
  const store = storage();
  if (!store) {
    return null;
  }

  let entries: OutboxEntry[] = [];

  try {
    const raw = store.getItem(outboxStorageKey(shareSlug));
    if (raw) {
      const parsed = JSON.parse(raw) as { entries?: unknown[] };
      entries = (parsed.entries ?? []).map(normalizeEntry).filter((entry): entry is OutboxEntry => entry !== null);
    }
  } catch {
    return null;
  }

  try {
    const legacyKey = `${LEGACY_PREFIX}${shareSlug}`;
    const legacyRaw = store.getItem(legacyKey);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as OfflineMutation[];
      const known = new Set(entries.map((entry) => entry.mutation.id));
      for (const mutation of Array.isArray(legacy) ? legacy : []) {
        if (mutation && typeof mutation.id === "string" && !known.has(mutation.id)) {
          entries.push(pendingEntry(mutation));
        }
      }
      saveOutbox(shareSlug, entries);
      store.removeItem(legacyKey);
    }
  } catch {
    // A corrupt legacy queue is not worth failing over.
  }

  return entries;
}

/** Returns false when the outbox could not be stored (it still lives in memory). */
export function saveOutbox(shareSlug: string, entries: readonly OutboxEntry[]): boolean {
  const store = storage();
  if (!store) {
    return false;
  }

  try {
    if (entries.length === 0) {
      store.removeItem(outboxStorageKey(shareSlug));
    } else {
      store.setItem(outboxStorageKey(shareSlug), JSON.stringify({ v: 2, entries }));
    }
    return true;
  } catch {
    // Storage full or unavailable: the outbox still works in memory for this
    // session, it just will not survive a reload.
    return false;
  }
}

/** Share slugs that have unsent changes stored on this device. */
export function listStoredOutboxes(): string[] {
  const store = storage();
  if (!store) {
    return [];
  }

  const slugs = new Set<string>();
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key?.startsWith(OUTBOX_PREFIX)) {
        slugs.add(key.slice(OUTBOX_PREFIX.length));
      } else if (key?.startsWith(LEGACY_PREFIX)) {
        slugs.add(key.slice(LEGACY_PREFIX.length));
      }
    }
  } catch {
    return [];
  }

  return [...slugs];
}

/**
 * Whether the snapshot already reflects this entry. Only a confirmed entry
 * can be reflected, and only in a snapshot this device requested after the
 * server acknowledged the change (both times are this device's clock, so no
 * clock skew is involved).
 */
export function isReflectedIn(entry: OutboxEntry, snapshot: ListPayload) {
  return (
    entry.state === "confirmed" &&
    entry.confirmedAt !== null &&
    snapshot._requestedAt !== undefined &&
    entry.confirmedAt < snapshot._requestedAt
  );
}

/**
 * What the user should see: the server snapshot with every change it does
 * not reflect yet replayed on top, in the order the user made them.
 */
export function applyOutbox(
  snapshot: ListPayload,
  entries: readonly OutboxEntry[],
  options: { stalled: boolean },
): ListPayload {
  let view = snapshot;
  const itemSync = new Map<string, "saving" | "waiting">();

  for (const entry of entries) {
    if (isReflectedIn(entry, snapshot)) {
      continue;
    }

    view = applyMutation(view, entry.mutation);

    if (entry.state === "pending") {
      const itemId = mutationItemId(entry.mutation);
      if (itemId) {
        itemSync.set(itemId, options.stalled ? "waiting" : "saving");
      }
    }
  }

  if (itemSync.size === 0) {
    return view;
  }

  return {
    ...view,
    items: view.items.map((item) => {
      const sync = itemSync.get(item.id);
      return sync ? { ...item, _sync: sync } : item;
    }),
  };
}
