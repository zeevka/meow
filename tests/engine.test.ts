import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";

import { ApiError } from "@/lib/http";
import { syncNow } from "@/lib/sync/clock";
import { ListSyncEngine, type SyncEvent } from "@/lib/sync/engine";
import { applyOutbox, readOutbox } from "@/lib/sync/outbox";
import type { ListMutation } from "@/lib/types";

import { SLUG, item, meta, payload } from "./support/fixtures";
import { installStorage, MemoryStorage } from "./support/memory-storage";

type Outcome = "ok" | "load-failed" | "network" | "server" | "auth" | "rejected";

function failure(outcome: Exclude<Outcome, "ok">): Error {
  switch (outcome) {
    case "load-failed":
      // What fetch() throws on iOS Safari when the connection drops.
      return new TypeError("Load failed");
    case "network":
      return new ApiError("No connection", { status: 0, kind: "network" });
    case "server":
      return new ApiError("Service unavailable", { status: 503, kind: "server" });
    case "auth":
      return new ApiError("Unauthorized", { status: 401, kind: "auth" });
    case "rejected":
      return new ApiError("Item not found", { status: 404, kind: "rejected" });
  }
}

/** Stands in for the API. Scripted outcomes, or held requests in manual mode. */
class FakeServer {
  calls: ListMutation[] = [];
  outcomes: Outcome[] = [];
  held: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = [];
  manual = false;

  send = (mutation: ListMutation): Promise<unknown> => {
    this.calls.push(mutation);
    if (this.manual) {
      return new Promise((resolve, reject) => this.held.push({ resolve, reject }));
    }
    const outcome = this.outcomes.shift() ?? "ok";
    return outcome === "ok" ? Promise.resolve({}) : Promise.reject(failure(outcome));
  };

  answer(outcome: Outcome = "ok") {
    const request = this.held.shift();
    assert.ok(request, "no request is waiting for an answer");
    if (outcome === "ok") {
      request.resolve({});
    } else {
      request.reject(failure(outcome));
    }
  }
}

/** Lets pending promises and the send loop run to completion. */
async function settle() {
  for (let index = 0; index < 30; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function check(itemId: string) {
  return { kind: "markInCart" as const, itemId, ...meta() };
}

const statusOf = (engine: ListSyncEngine, base = payload([item("milk", "Milk"), item("eggs", "Eggs")])) =>
  Object.fromEntries(
    applyOutbox(base, engine.getSnapshot().entries, { stalled: false }).items.map((entry) => [entry.id, entry.status]),
  );

describe("ListSyncEngine", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-01T10:00:00.000Z") });
  });

  afterEach(() => {
    mock.timers.reset();
  });

  test("sends changes one at a time, in the order they were made", async () => {
    const server = new FakeServer();
    server.manual = true;
    const engine = new ListSyncEngine(SLUG, server.send);

    engine.enqueue(check("milk"));
    engine.enqueue(check("eggs"));
    engine.enqueue({ kind: "restore", itemId: "milk", sortIndex: 1, ...meta() });
    await settle();
    assert.equal(server.calls.length, 1, "only the first change is in flight");
    assert.equal(engine.getSnapshot().sending, true);

    server.answer();
    await settle();
    server.answer();
    await settle();
    server.answer();
    await settle();

    assert.deepEqual(
      server.calls.map((call) => `${call.kind}:${"itemId" in call ? call.itemId : ""}`),
      ["markInCart:milk", "markInCart:eggs", "restore:milk"],
    );
    assert.equal(engine.getSnapshot().pendingCount, 0);
  });

  test("keeps the order even if the device clock jumps backwards", async () => {
    const server = new FakeServer();
    server.manual = true;
    const engine = new ListSyncEngine(SLUG, server.send);

    engine.enqueue(check("milk"));
    mock.timers.setTime(Date.now() - 60_000);
    engine.enqueue({ kind: "restore", itemId: "milk", sortIndex: 1, ...meta() });

    const [first, second] = engine.getSnapshot().entries;
    assert.equal(first.mutation.kind, "markInCart");
    assert.equal(second.mutation.kind, "restore");
    assert.ok(second.mutation.createdAt > first.mutation.createdAt);
  });

  test("the sync clock never repeats, even within one millisecond", () => {
    const first = syncNow();
    const second = syncNow();
    const third = syncNow();
    assert.ok(first < second && second < third);
    assert.ok(third - first < 1, "and stays on the millisecond scale");
  });

  test("a dropped connection keeps the change on screen and retries it until it is saved", async () => {
    const server = new FakeServer();
    server.outcomes = ["load-failed", "network", "ok"];
    const engine = new ListSyncEngine(SLUG, server.send);

    engine.enqueue(check("eggs"));
    await settle();
    assert.equal(server.calls.length, 1);
    assert.equal(engine.getSnapshot().stalled, true);
    assert.equal(engine.getSnapshot().errorKind, "network");
    assert.equal(engine.getSnapshot().pendingCount, 1);
    assert.equal(statusOf(engine).eggs, "in_cart", "the check stays visible while waiting");

    mock.timers.tick(1_500);
    await settle();
    assert.equal(server.calls.length, 2, "retried after a short backoff");

    mock.timers.tick(3_000);
    await settle();
    assert.equal(server.calls.length, 3);
    assert.equal(engine.getSnapshot().pendingCount, 0);
    assert.equal(engine.getSnapshot().stalled, false);
    assert.equal(statusOf(engine).eggs, "in_cart");
  });

  test("a successful read retries a change that is waiting on the network right away", async () => {
    const server = new FakeServer();
    server.outcomes = ["network", "ok"];
    const engine = new ListSyncEngine(SLUG, server.send);

    engine.enqueue(check("eggs"));
    await settle();
    assert.equal(server.calls.length, 1);

    engine.notifyHealthyRead();
    await settle();
    assert.equal(server.calls.length, 2);
    assert.equal(engine.getSnapshot().pendingCount, 0);
  });

  test("a change the server refuses is dropped and reported; the next one still goes out", async () => {
    const server = new FakeServer();
    server.outcomes = ["rejected", "ok"];
    const engine = new ListSyncEngine(SLUG, server.send);
    const events: SyncEvent[] = [];
    engine.onEvent((event) => events.push(event));

    engine.enqueue(check("milk"));
    engine.enqueue(check("eggs"));
    await settle();

    assert.equal(server.calls.length, 2);
    assert.equal(events[0].type, "rejected");
    assert.equal(events[0].type === "rejected" && events[0].message, "Item not found");
    assert.deepEqual(events[1], { type: "confirmed", mutation: server.calls[1], drained: true });
    assert.deepEqual(statusOf(engine), { milk: "active", eggs: "in_cart" });
  });

  test("a server error is retried, and given up only after repeated failures while reads work", async () => {
    const server = new FakeServer();
    server.outcomes = Array(6).fill("server");
    const engine = new ListSyncEngine(SLUG, server.send);
    const events: SyncEvent[] = [];
    engine.onEvent((event) => events.push(event));

    engine.notifyHealthyRead();
    engine.enqueue(check("milk"));
    await settle();

    for (let attempt = 2; attempt <= 5; attempt += 1) {
      engine.notifyHealthyRead();
      engine.kick({ resetBackoff: true });
      await settle();
      assert.equal(server.calls.length, attempt);
      assert.equal(events.length, 0, `still retrying after ${attempt} failures`);
    }

    engine.notifyHealthyRead();
    engine.kick({ resetBackoff: true });
    await settle();
    assert.equal(server.calls.length, 6);
    assert.equal(events[0]?.type, "rejected");
  });

  test("server errors while nothing else works either never drop the change", async () => {
    const server = new FakeServer();
    server.outcomes = Array(20).fill("server");
    const engine = new ListSyncEngine(SLUG, server.send);
    const events: SyncEvent[] = [];
    engine.onEvent((event) => events.push(event));

    engine.enqueue(check("milk"));
    for (let attempt = 0; attempt < 19; attempt += 1) {
      await settle();
      engine.kick({ resetBackoff: true });
    }
    await settle();

    assert.equal(server.calls.length, 20);
    assert.equal(events.length, 0);
    assert.equal(engine.getSnapshot().pendingCount, 1);
  });

  test("an expired session keeps the change and retries slowly", async () => {
    const server = new FakeServer();
    server.outcomes = ["auth", "ok"];
    const engine = new ListSyncEngine(SLUG, server.send);

    engine.enqueue(check("milk"));
    await settle();
    assert.equal(engine.getSnapshot().errorKind, "auth");

    mock.timers.tick(20_000);
    await settle();
    assert.equal(server.calls.length, 1, "no hammering while signed out");

    mock.timers.tick(20_000);
    await settle();
    assert.equal(server.calls.length, 2);
    assert.equal(engine.getSnapshot().pendingCount, 0);
  });

  test("an acknowledged change is kept until a read that started after the acknowledgement", async () => {
    const server = new FakeServer();
    const engine = new ListSyncEngine(SLUG, server.send);
    const requestedBefore = syncNow();

    engine.enqueue(check("milk"));
    await settle();
    assert.equal(engine.getSnapshot().entries[0].state, "confirmed");

    engine.prune({ _requestedAt: requestedBefore });
    assert.equal(engine.getSnapshot().entries.length, 1, "a read from before must not retire it");

    engine.prune({});
    assert.equal(engine.getSnapshot().entries.length, 1, "a server render must not retire it");

    engine.prune({ _requestedAt: syncNow() });
    assert.equal(engine.getSnapshot().entries.length, 0, "a read started right after, even in the same millisecond");
  });

  describe("on the device", () => {
    let storage: MemoryStorage;
    let uninstall: () => void;

    beforeEach(() => {
      storage = new MemoryStorage();
      uninstall = installStorage(storage);
    });

    afterEach(() => {
      uninstall();
    });

    test("unsent changes survive closing the app and are sent by the next visit", async () => {
      const offline = new FakeServer();
      offline.manual = true;
      const before = new ListSyncEngine(SLUG, offline.send);
      const added = before.enqueue({
        kind: "add",
        listId: payload([]).list.id,
        itemId: "hummus",
        name: "Hummus",
        sortIndex: 3,
        ...meta(),
      });
      await settle();

      const server = new FakeServer();
      const after = new ListSyncEngine(SLUG, server.send);
      assert.equal(after.getSnapshot().pendingCount, 1);

      after.kick();
      await settle();
      assert.equal(server.calls[0]?.id, added.id);
      assert.equal(after.getSnapshot().pendingCount, 0);
    });

    test("a full storage still syncs from memory", async () => {
      storage.failWrites = true;
      const server = new FakeServer();
      const engine = new ListSyncEngine(SLUG, server.send);

      engine.enqueue(check("milk"));
      await settle();
      assert.equal(server.calls.length, 1);
      assert.equal(engine.getSnapshot().pendingCount, 0);
    });

    test("two tabs: changes made in both are kept, neither overwrites the other", async () => {
      const serverA = new FakeServer();
      serverA.manual = true;
      const serverB = new FakeServer();
      serverB.manual = true;
      const tabA = new ListSyncEngine(SLUG, serverA.send);
      const tabB = new ListSyncEngine(SLUG, serverB.send);

      tabA.enqueue(check("milk"));
      mock.timers.tick(250);
      // Tab B has not seen tab A's write yet.
      tabB.enqueue(check("eggs"));

      const stored = readOutbox(SLUG) ?? [];
      assert.deepEqual(
        stored.map((entry) => ("itemId" in entry.mutation ? entry.mutation.itemId : null)),
        ["milk", "eggs"],
      );
    });

    test("two tabs: a stale tab never turns a saved change back into one to send again", async () => {
      const serverA = new FakeServer();
      serverA.manual = true;
      const tabA = new ListSyncEngine(SLUG, serverA.send);
      const serverB = new FakeServer();
      const tabB = new ListSyncEngine(SLUG, serverB.send);

      tabA.enqueue(check("milk"));
      await settle();
      tabB.reloadFromStorage(); // tab B sees the change while it is still pending
      serverA.answer();
      await settle(); // tab A saved it; tab B has not heard yet

      tabB.enqueue(check("eggs"));
      await settle();

      assert.deepEqual(
        serverB.calls.map((call) => ("itemId" in call ? call.itemId : null)),
        ["eggs"],
        "tab B must not resend milk",
      );
      const milk = (readOutbox(SLUG) ?? []).find((entry) => "itemId" in entry.mutation && entry.mutation.itemId === "milk");
      assert.equal(milk?.state, "confirmed");
    });

    test("two tabs: a change finished in the other tab stays visible here until this tab reads it", async () => {
      const serverA = new FakeServer();
      const tabA = new ListSyncEngine(SLUG, serverA.send);
      const tabB = new ListSyncEngine(SLUG, new FakeServer().send);
      const events: SyncEvent[] = [];
      tabB.onEvent((event) => events.push(event));
      const staleForB = { ...payload([item("milk", "Milk"), item("eggs", "Eggs")]), _requestedAt: syncNow() };

      tabA.enqueue(check("eggs"));
      await settle();
      tabB.reloadFromStorage();
      assert.equal(statusOf(tabB, staleForB).eggs, "in_cart");

      tabA.prune({ _requestedAt: syncNow() }); // tab A read it back and forgets it
      assert.equal(readOutbox(SLUG)?.length ?? 0, 0);

      tabB.reloadFromStorage();
      assert.equal(statusOf(tabB, staleForB).eggs, "in_cart", "no flicker in tab B");
      assert.deepEqual(events, [{ type: "settled-elsewhere" }]);

      tabB.prune({ _requestedAt: syncNow() });
      assert.equal(tabB.getSnapshot().entries.length, 0);
    });
  });
});
