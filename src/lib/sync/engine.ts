import { classifyError, type ApiErrorKind } from "@/lib/http";
import { syncNow } from "@/lib/sync/clock";
import {
  outboxStorageKey,
  pendingEntry,
  readOutbox,
  saveOutbox,
  type OutboxEntry,
} from "@/lib/sync/outbox";
import type { ListMutation, ListMutationInput, ListPayload } from "@/lib/types";

/**
 * The per-list sync engine. It owns the outbox and the only loop that sends
 * it, so for one list:
 *
 *   - changes reach the server one at a time, in the order the user made
 *     them (a later "undo" can never be overtaken by the original action);
 *   - a change is only forgotten once the server acknowledged it AND a
 *     snapshot requested after that acknowledgement has arrived;
 *   - anything that fails for a reason retrying can fix (no signal, timeout,
 *     server hiccup, expired session) is kept and retried automatically,
 *     surviving reloads and app restarts;
 *   - only a change the server explicitly refuses is dropped, and the UI is
 *     told so it can say so.
 *
 * Every endpoint behind `send` is idempotent (fixed item ids, "set" style
 * updates), so resending after an ambiguous failure is always safe.
 */

export type SyncSnapshot = {
  entries: readonly OutboxEntry[];
  /** Entries the server has not acknowledged yet. */
  pendingCount: number;
  /** A request is in flight right now. */
  sending: boolean;
  /** The next change failed at least once and is waiting to be retried. */
  stalled: boolean;
  /** Why the next change last failed, while stalled. */
  errorKind: ApiErrorKind | null;
};

/** What the server render and the first hydration pass see. */
export const EMPTY_SYNC_SNAPSHOT: SyncSnapshot = Object.freeze({
  entries: [],
  pendingCount: 0,
  sending: false,
  stalled: false,
  errorKind: null,
});

export type SyncEvent =
  | { type: "confirmed"; mutation: ListMutation; drained: boolean }
  | { type: "rejected"; mutation: ListMutation; message: string }
  /** Another tab finished some changes; a fresh read will show their outcome. */
  | { type: "settled-elsewhere" };

type SendFn = (mutation: ListMutation) => Promise<unknown>;

/** A failing write is only counted against the change while reads succeed. */
const POISON_STRIKES = 6;
const HEALTHY_READ_WINDOW_MS = 30_000;
/** Upper bound on how long a change finished by another tab is still overlaid here. */
const RETIRED_TTL_MS = 120_000;

/** Of two copies of the same entry (memory vs storage), the one that got further. */
function furthest(left: OutboxEntry, right: OutboxEntry) {
  if (left.state !== right.state) {
    return left.state === "confirmed" ? left : right;
  }
  if (left.state === "confirmed") {
    return (left.confirmedAt ?? 0) >= (right.confirmedAt ?? 0) ? left : right;
  }
  return left.attempts >= right.attempts ? left : right;
}

/** Creation order; ties (two tabs, same millisecond) broken the same way in every tab. */
function byCreatedAt(left: OutboxEntry, right: OutboxEntry) {
  return (
    left.mutation.createdAt.localeCompare(right.mutation.createdAt) ||
    left.mutation.id.localeCompare(right.mutation.id)
  );
}

function backoffMs(attempts: number, kind: ApiErrorKind) {
  if (kind === "auth") {
    return 30_000;
  }

  const base = kind === "network" ? 1_000 : 2_000;
  const cap = kind === "network" ? 15_000 : 30_000;
  const delay = Math.min(cap, base * 2 ** Math.max(0, attempts - 1));
  // Jitter so several phones coming back online do not retry in lockstep.
  return Math.round(delay * (0.8 + Math.random() * 0.4));
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Request failed";
}

async function withLock(name: string, task: () => Promise<void>) {
  // One sender per list across all open tabs of this browser.
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks?.request) {
    await locks.request(name, task);
    return;
  }
  await task();
}

export class ListSyncEngine {
  readonly shareSlug: string;
  private entries: OutboxEntry[];
  /** Ids this tab dropped, or saw another tab drop: never resurrected from storage. */
  private removedIds = new Set<string>();
  /** Ids that were in storage the last time this tab read or wrote it. */
  private persistedIds = new Set<string>();
  /**
   * Changes another tab finished and removed from storage, kept on screen
   * here until this tab has a snapshot that contains them.
   */
  private retired = new Map<string, OutboxEntry>();
  private sendingId: string | null = null;
  private running = false;
  private rerun = false;
  private nextRetryAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastHealthyReadAt = 0;
  private snapshot: SyncSnapshot;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<(event: SyncEvent) => void>();
  private send: SendFn;

  constructor(shareSlug: string, send: SendFn) {
    this.shareSlug = shareSlug;
    this.send = send;
    const stored = readOutbox(shareSlug);
    this.entries = stored ?? [];
    this.persistedIds = new Set(this.entries.map((entry) => entry.mutation.id));
    this.snapshot = this.buildSnapshot();
  }

  // ---------------------------------------------------------------------
  // React-facing API (useSyncExternalStore)
  // ---------------------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  onEvent(listener: (event: SyncEvent) => void) {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  // ---------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------

  enqueue(input: ListMutationInput): ListMutation {
    // createdAt orders the outbox, so it must never go backwards, even if
    // the device clock does (network time correction, manual change).
    const latest = this.entries.reduce(
      (max, entry) => Math.max(max, Date.parse(entry.mutation.createdAt) || 0),
      0,
    );
    const mutation = {
      ...input,
      id: crypto.randomUUID(),
      shareSlug: this.shareSlug,
      createdAt: new Date(Math.max(Date.now(), latest + 1)).toISOString(),
    } as ListMutation;

    this.entries = [...this.entries, pendingEntry(mutation)];
    this.commit();
    this.kick();
    return mutation;
  }

  /** Drops acknowledged entries that a snapshot requested at `requestedAt` already contains. */
  prune(snapshot: Pick<ListPayload, "_requestedAt">) {
    const requestedAt = snapshot._requestedAt;
    if (requestedAt === undefined) {
      return;
    }

    const isContained = (entry: OutboxEntry) =>
      entry.state === "confirmed" && entry.confirmedAt !== null && entry.confirmedAt < requestedAt;

    let retiredChanged = false;
    for (const [id, entry] of this.retired) {
      if (isContained(entry)) {
        this.retired.delete(id);
        retiredChanged = true;
      }
    }

    const keep = this.entries.filter((entry) => !isContained(entry));

    if (keep.length !== this.entries.length) {
      for (const entry of this.entries) {
        if (!keep.includes(entry)) {
          this.removedIds.add(entry.mutation.id);
        }
      }
      this.entries = keep;
      this.commit();
    } else if (retiredChanged) {
      this.commit({ persist: false });
    }
  }

  /**
   * A read just succeeded, so the network works. A change that is waiting
   * because of the network is retried right away instead of after its
   * backoff.
   */
  notifyHealthyRead() {
    this.lastHealthyReadAt = Date.now();
    const head = this.head();
    if (head && head.errorKind === "network" && this.nextRetryAt > Date.now()) {
      this.kick({ resetBackoff: true });
    }
  }

  /** Try now: connectivity came back, the app came to the foreground, etc. */
  kick(options?: { resetBackoff?: boolean }) {
    if (options?.resetBackoff) {
      this.nextRetryAt = 0;
    }

    if (this.running) {
      this.rerun = true;
      return;
    }

    if (!this.head()) {
      return;
    }

    void this.run();
  }

  // ---------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------

  private head() {
    return this.entries.find((entry) => entry.state === "pending") ?? null;
  }

  private buildSnapshot(): SyncSnapshot {
    const head = this.head();
    const expiredBefore = Date.now() - RETIRED_TTL_MS;
    for (const [id, entry] of this.retired) {
      if ((entry.confirmedAt ?? 0) < expiredBefore) {
        this.retired.delete(id);
      }
    }
    return {
      entries:
        this.retired.size === 0
          ? this.entries
          : [...this.entries, ...this.retired.values()].sort(byCreatedAt),
      pendingCount: this.entries.filter((entry) => entry.state === "pending").length,
      sending: this.sendingId !== null,
      stalled: head !== null && head.attempts > 0,
      errorKind: head && head.attempts > 0 ? head.errorKind : null,
    };
  }

  /** Persists, then notifies subscribers. */
  private commit(options?: { persist?: boolean }) {
    if (options?.persist !== false) {
      this.persist();
    }
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * Folds the stored outbox (which other tabs of this browser also write)
   * into this tab's copy:
   *   - an entry both have keeps whichever copy got further (so a stale tab
   *     can never turn a confirmed change back into one to send again);
   *   - an entry only storage has was added by another tab;
   *   - an entry only memory has is new here, unless it was stored before,
   *     in which case another tab finished it.
   */
  private mergeStored(stored: OutboxEntry[]) {
    const storedById = new Map(stored.map((entry) => [entry.mutation.id, entry]));
    const next: OutboxEntry[] = [];
    let settledElsewhere = false;

    for (const entry of this.entries) {
      const id = entry.mutation.id;
      const fromStorage = storedById.get(id);
      if (fromStorage) {
        next.push(furthest(entry, fromStorage));
        storedById.delete(id);
      } else if (this.persistedIds.has(id) && id !== this.sendingId) {
        this.removedIds.add(id);
        // If it was refused rather than saved, the fresh read that follows
        // shows that; until then keep showing it rather than blink.
        this.retired.set(id, {
          ...entry,
          state: "confirmed",
          confirmedAt:
            entry.state === "confirmed" && entry.confirmedAt !== null ? entry.confirmedAt : syncNow(),
        });
        settledElsewhere = true;
      } else {
        next.push(entry);
      }
    }

    for (const entry of storedById.values()) {
      if (!this.removedIds.has(entry.mutation.id)) {
        next.push(entry);
      }
    }

    this.entries = next.sort(byCreatedAt);
    this.persistedIds = new Set(stored.map((entry) => entry.mutation.id));
    return settledElsewhere;
  }

  private persist() {
    const stored = readOutbox(this.shareSlug);
    const settledElsewhere = stored !== null && this.mergeStored(stored);

    if (saveOutbox(this.shareSlug, this.entries)) {
      this.persistedIds = new Set(this.entries.map((entry) => entry.mutation.id));
    }

    if (settledElsewhere) {
      queueMicrotask(() => this.emit({ type: "settled-elsewhere" }));
    }
  }

  /** Another tab may have changed the stored outbox. */
  reloadFromStorage() {
    const stored = readOutbox(this.shareSlug);
    if (stored === null) {
      // Unreadable: keep what we have in memory rather than guess.
      return;
    }

    const settledElsewhere = this.mergeStored(stored);
    this.commit({ persist: false });

    if (settledElsewhere) {
      this.emit({ type: "settled-elsewhere" });
    }
  }

  private emit(event: SyncEvent) {
    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch (error) {
        console.error("[sync] listener failed", error);
      }
    }
  }

  private schedule(delayMs: number) {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.kick();
    }, Math.max(0, delayMs));
  }

  private replaceEntry(id: string, update: (entry: OutboxEntry) => OutboxEntry | null) {
    const next: OutboxEntry[] = [];
    for (const entry of this.entries) {
      if (entry.mutation.id !== id) {
        next.push(entry);
        continue;
      }
      const updated = update(entry);
      if (updated) {
        next.push(updated);
      } else {
        this.removedIds.add(id);
      }
    }
    this.entries = next;
  }

  private async run() {
    this.running = true;
    try {
      await withLock(`meow-sync:${this.shareSlug}`, async () => {
        // Another tab may have sent some of these while we waited for the lock.
        this.reloadFromStorage();
        await this.drain();
      });
    } catch (error) {
      console.error("[sync] send loop failed", error);
      this.schedule(5_000);
    } finally {
      this.running = false;
      if (this.rerun) {
        this.rerun = false;
        this.kick();
      }
    }
  }

  private async drain() {
    for (;;) {
      const head = this.head();
      if (!head) {
        return;
      }

      const wait = this.nextRetryAt - Date.now();
      if (wait > 0) {
        this.schedule(wait);
        return;
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        // Offline: the "online" event will kick us. The slow timer is only a
        // safety net for browsers that misreport onLine.
        this.schedule(15_000);
        return;
      }

      const id = head.mutation.id;
      this.sendingId = id;
      this.commit({ persist: false });

      let failure: unknown = null;
      let ok = false;
      try {
        await this.send(head.mutation);
        ok = true;
      } catch (error) {
        failure = error;
      }

      this.sendingId = null;

      if (ok) {
        this.nextRetryAt = 0;
        this.replaceEntry(id, (entry) => ({
          ...entry,
          state: "confirmed",
          confirmedAt: syncNow(),
          attempts: 0,
          strikes: 0,
          lastError: null,
          errorKind: null,
        }));
        this.commit();
        this.emit({ type: "confirmed", mutation: head.mutation, drained: this.head() === null });
        continue;
      }

      const kind = classifyError(failure);
      const message = errorMessage(failure);
      const readsHealthy = Date.now() - this.lastHealthyReadAt < HEALTHY_READ_WINDOW_MS;
      const strikes = head.strikes + (kind === "server" && readsHealthy ? 1 : 0);

      if (kind === "rejected" || strikes >= POISON_STRIKES) {
        this.replaceEntry(id, () => null);
        this.commit();
        this.emit({ type: "rejected", mutation: head.mutation, message });
        continue;
      }

      const attempts = head.attempts + 1;
      this.replaceEntry(id, (entry) => ({
        ...entry,
        attempts,
        strikes,
        lastError: message,
        errorKind: kind,
      }));
      this.nextRetryAt = Date.now() + backoffMs(attempts, kind);
      this.commit();
      this.schedule(this.nextRetryAt - Date.now());
      return;
    }
  }
}

// -------------------------------------------------------------------------
// Registry: one engine per list for the lifetime of the page, so a change
// keeps syncing after the user navigates away from the list.
// -------------------------------------------------------------------------

const engines = new Map<string, ListSyncEngine>();
let defaultSend: SendFn | null = null;
let listening = false;

function kickAll() {
  for (const engine of engines.values()) {
    engine.kick({ resetBackoff: true });
  }
}

function startGlobalListeners() {
  if (listening || typeof window === "undefined") {
    return;
  }
  listening = true;

  window.addEventListener("online", kickAll);
  window.addEventListener("focus", kickAll);
  window.addEventListener("pageshow", kickAll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      kickAll();
    }
  });
  window.addEventListener("storage", (event) => {
    if (!event.key) {
      return;
    }
    for (const engine of engines.values()) {
      if (event.key === outboxStorageKey(engine.shareSlug)) {
        engine.reloadFromStorage();
        engine.kick();
      }
    }
  });
}

export function configureSyncTransport(send: SendFn) {
  defaultSend = send;
}

export function getListSync(shareSlug: string): ListSyncEngine {
  let engine = engines.get(shareSlug);
  if (!engine) {
    if (!defaultSend) {
      throw new Error("configureSyncTransport() must be called before getListSync()");
    }
    engine = new ListSyncEngine(shareSlug, defaultSend);
    engines.set(shareSlug, engine);
    startGlobalListeners();
    engine.kick();
  }
  return engine;
}
