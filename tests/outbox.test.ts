import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

import { applyOutbox, listStoredOutboxes, pendingEntry, readOutbox, saveOutbox, type OutboxEntry } from "@/lib/sync/outbox";
import type { ListPayload } from "@/lib/types";

import { installStorage, MemoryStorage } from "./support/memory-storage";
import { LIST_ID, SLUG, item, meta, mutation, payload, statuses } from "./support/fixtures";

const milk = item("milk", "Milk", { sort_index: 1 });
const eggs = item("eggs", "Eggs", { sort_index: 2 });
const coffee = item("coffee", "Coffee", { sort_index: 3 });

function confirmed(entry: OutboxEntry, confirmedAt: number): OutboxEntry {
  return { ...entry, state: "confirmed", confirmedAt };
}

function snapshot(items = [milk, eggs, coffee], requestedAt?: number): ListPayload {
  return { ...payload(items), _requestedAt: requestedAt };
}

describe("applyOutbox", () => {
  test("a change the server has not seen yet is shown on top of any snapshot", () => {
    const mark = pendingEntry(mutation({ kind: "markInCart", itemId: "eggs", ...meta() }));
    const view = applyOutbox(snapshot(), [mark], { stalled: false });

    assert.deepEqual(statuses(view), { Milk: "active", Eggs: "in_cart", Coffee: "active" });
    assert.equal(view.items[1]._sync, "saving");
  });

  test("a failing change is shown as waiting, not undone", () => {
    const mark = pendingEntry(mutation({ kind: "markInCart", itemId: "eggs", ...meta() }));
    const view = applyOutbox(snapshot(), [mark], { stalled: true });

    assert.equal(view.items[1].status, "in_cart");
    assert.equal(view.items[1]._sync, "waiting");
  });

  test("the reported flicker: a poll that started before the change lands after it", () => {
    // 1000: poll A starts. 1100: user checks Eggs. 1300: the server confirms.
    // 1400: poll A returns with Eggs still active. Before, this response
    // overwrote the screen and Eggs jumped back until the next poll.
    const mark = confirmed(pendingEntry(mutation({ kind: "markInCart", itemId: "eggs", ...meta() })), 1300);

    const stale = applyOutbox(snapshot([milk, eggs, coffee], 1000), [mark], { stalled: false });
    assert.equal(stale.items[1].status, "in_cart", "a stale poll must not undo the check");

    const fresh = applyOutbox(
      snapshot([milk, { ...eggs, status: "in_cart" }, coffee], 1500),
      [mark],
      { stalled: false },
    );
    assert.equal(fresh.items[1].status, "in_cart");
    assert.equal(fresh.items[1]._sync, undefined, "an acknowledged change is not marked as saving");
  });

  test("the reported delete flicker: a deleted item does not come back from a stale read", () => {
    const remove = confirmed(pendingEntry(mutation({ kind: "delete", itemId: "coffee", ...meta() })), 1300);
    const stale = applyOutbox(snapshot([milk, eggs, coffee], 1000), [remove], { stalled: false });

    assert.deepEqual(
      stale.items.map((entry) => entry.name),
      ["Milk", "Eggs"],
    );
  });

  test("several quick changes all stay visible while any of them is in flight", () => {
    const entries = [
      confirmed(pendingEntry(mutation({ kind: "markInCart", itemId: "milk", ...meta() })), 1100),
      pendingEntry(mutation({ kind: "markInCart", itemId: "eggs", ...meta() })),
      pendingEntry(mutation({ kind: "delete", itemId: "coffee", ...meta() })),
    ];
    // A snapshot that already has the first change, but not the others.
    const view = applyOutbox(
      snapshot([{ ...milk, status: "in_cart" }, eggs, coffee], 1200),
      entries,
      { stalled: false },
    );

    assert.deepEqual(statuses(view), { Milk: "in_cart", Eggs: "in_cart" });
  });

  test("changes replay in the order they were made", () => {
    const entries = [
      pendingEntry(mutation({ kind: "markInCart", itemId: "eggs", ...meta() })),
      pendingEntry(mutation({ kind: "restore", itemId: "eggs", sortIndex: 2, ...meta() })),
    ];
    const view = applyOutbox(snapshot(), entries, { stalled: false });

    assert.equal(view.items[1].status, "active", "check then undo ends unchecked");
  });

  test("another device's change wins once this device's change is in the snapshot", () => {
    // This device checked Eggs (confirmed at 1100); later another device
    // unchecked it. The fresh snapshot (requested at 1500) shows theirs.
    const mark = confirmed(pendingEntry(mutation({ kind: "markInCart", itemId: "eggs", ...meta() })), 1100);
    const view = applyOutbox(snapshot([milk, eggs, coffee], 1500), [mark], { stalled: false });

    assert.equal(view.items[1].status, "active");
  });

  test("a server-rendered snapshot (no request time) never counts as containing a change", () => {
    const mark = confirmed(pendingEntry(mutation({ kind: "markInCart", itemId: "eggs", ...meta() })), 1100);
    const view = applyOutbox(snapshot([milk, eggs, coffee], undefined), [mark], { stalled: false });

    assert.equal(view.items[1].status, "in_cart");
  });

  test("with nothing to apply, the snapshot object is returned as is", () => {
    const base = snapshot();
    assert.equal(applyOutbox(base, [], { stalled: false }), base);
  });
});

describe("outbox storage", () => {
  let restore: (() => void) | null = null;

  afterEach(() => {
    restore?.();
    restore = null;
  });

  test("round-trips entries and removes the key when empty", () => {
    const storage = new MemoryStorage();
    restore = installStorage(storage);

    const entry = pendingEntry(mutation({ kind: "archive", itemId: "milk", ...meta() }));
    assert.equal(saveOutbox(SLUG, [entry]), true);
    assert.deepEqual(readOutbox(SLUG), [entry]);
    assert.deepEqual(listStoredOutboxes(), [SLUG]);

    assert.equal(saveOutbox(SLUG, []), true);
    assert.equal(storage.length, 0);
  });

  test("adopts changes queued by the previous app version", () => {
    const storage = new MemoryStorage();
    restore = installStorage(storage);

    const legacy = mutation({ kind: "add", listId: LIST_ID, itemId: "hummus", name: "Hummus", sortIndex: 4, ...meta() });
    storage.setItem(`pantry-paper-queue:${SLUG}`, JSON.stringify([legacy]));

    assert.deepEqual(listStoredOutboxes(), [SLUG]);
    const entries = readOutbox(SLUG);
    assert.equal(entries?.length, 1);
    assert.equal(entries?.[0].mutation.id, legacy.id);
    assert.equal(entries?.[0].state, "pending");
    assert.equal(storage.getItem(`pantry-paper-queue:${SLUG}`), null, "legacy key is migrated away");
    assert.notEqual(storage.getItem(`pantry-paper-outbox:${SLUG}`), null);
  });

  test("a corrupt entry is skipped instead of breaking the whole outbox", () => {
    const storage = new MemoryStorage();
    restore = installStorage(storage);

    const good = pendingEntry(mutation({ kind: "archive", itemId: "milk", ...meta() }));
    storage.setItem(`pantry-paper-outbox:${SLUG}`, JSON.stringify({ v: 2, entries: [null, { nope: 1 }, good] }));

    assert.deepEqual(readOutbox(SLUG), [good]);
  });

  test("unreadable or unavailable storage is reported, not mistaken for an empty outbox", () => {
    restore = installStorage(new MemoryStorage());
    (globalThis as { window?: { localStorage: Storage } }).window!.localStorage.setItem(
      `pantry-paper-outbox:${SLUG}`,
      "{not json",
    );
    assert.equal(readOutbox(SLUG), null);

    restore();
    restore = null;
    assert.equal(readOutbox(SLUG), null, "no window at all");
  });

  test("a full storage reports failure instead of throwing", () => {
    const storage = new MemoryStorage();
    storage.failWrites = true;
    restore = installStorage(storage);

    const entry = pendingEntry(mutation({ kind: "archive", itemId: "milk", ...meta() }));
    assert.equal(saveOutbox(SLUG, [entry]), false);
  });
});
