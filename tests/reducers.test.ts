import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { applyMutation, mutationItemId } from "@/lib/sync/reducers";

import { LIST_ID, at, item, meta, mutation, payload, statuses } from "./support/fixtures";

const milk = item("milk", "Milk", { sort_index: 1 });
const eggs = item("eggs", "Eggs", { sort_index: 2 });
const bread = item("bread", "Bread", { sort_index: 3 });

describe("applyMutation", () => {
  test("every reducer is idempotent: applying a change twice equals applying it once", () => {
    const base = payload([
      milk,
      item("eggs", "Eggs", { sort_index: 2, status: "in_cart" }),
      item("bread", "Bread", { sort_index: 3, status: "archived", archived_at: at(5), amount: 0 }),
    ]);

    const changes = [
      mutation({ kind: "add", listId: LIST_ID, itemId: "hummus", name: "Hummus", sortIndex: 9, ...meta() }),
      mutation({ kind: "updateName", itemId: "milk", name: "Oat milk", ...meta() }),
      mutation({ kind: "setCategory", itemId: "milk", category: "dairy", ...meta() }),
      mutation({ kind: "setTags", itemId: "milk", tagIds: ["t1", "t1", "t2"], ...meta() }),
      mutation({ kind: "setAmount", itemId: "bread", amount: 2, sortIndex: 7, ...meta() }),
      mutation({ kind: "setAmount", itemId: "milk", amount: 0, sortIndex: 7, ...meta() }),
      mutation({ kind: "markInCart", itemId: "milk", ...meta() }),
      mutation({ kind: "archive", itemId: "milk", ...meta() }),
      mutation({ kind: "restore", itemId: "bread", sortIndex: 8, ...meta() }),
      mutation({ kind: "delete", itemId: "milk", ...meta() }),
      mutation({ kind: "startShopping", listId: LIST_ID }),
      mutation({ kind: "finishShopping", listId: LIST_ID, ...meta() }),
      mutation({ kind: "archiveAll", listId: LIST_ID, ...meta() }),
      mutation({ kind: "restoreAll", listId: LIST_ID, ...meta() }),
      mutation({ kind: "renameList", listId: LIST_ID, title: "  Weekly shop " }),
      mutation({ kind: "clearAiCategories" }),
    ];

    for (const change of changes) {
      const once = applyMutation(base, change);
      const twice = applyMutation(once, change);
      assert.deepEqual(twice, once, `${change.kind} is not idempotent`);
    }
  });

  test("timestamps come from the change, not the clock, so replays are identical", () => {
    const change = mutation({ kind: "markInCart", itemId: "milk", ...meta() }, at(120));
    const first = applyMutation(payload([milk]), change);
    const second = applyMutation(payload([milk]), change);

    assert.deepEqual(first, second);
    assert.equal(first.items[0].updated_at, at(120));
  });

  test("a change to an item that no longer exists is a no-op", () => {
    const base = payload([milk]);
    for (const kind of ["markInCart", "archive", "delete"] as const) {
      const result = applyMutation(base, mutation({ kind, itemId: "gone", ...meta() }));
      assert.equal(result, base, kind);
    }
  });

  test("add appends the item with the id the client chose, and never duplicates it", () => {
    const change = mutation({
      kind: "add",
      listId: LIST_ID,
      itemId: "hummus",
      name: "  Hummus ",
      sortIndex: 4,
      ...meta(),
    });
    const result = applyMutation(payload([milk, eggs, bread]), change);

    assert.deepEqual(
      result.items.map((entry) => entry.id),
      ["milk", "eggs", "bread", "hummus"],
    );
    assert.equal(result.items[3].name, "Hummus");
    assert.equal(result.items[3].normalized_name, "hummus");
    assert.equal(result.items[3].status, "active");

    const already = payload([milk, item("hummus", "Hummus", { sort_index: 4 })]);
    assert.equal(applyMutation(already, change), already);
  });

  test("checking an item: in the cart while shopping, bought otherwise", () => {
    const base = payload([milk, eggs]);

    const inCart = applyMutation(base, mutation({ kind: "markInCart", itemId: "milk", ...meta() }));
    assert.deepEqual(statuses(inCart), { Milk: "in_cart", Eggs: "active" });

    const bought = applyMutation(base, mutation({ kind: "archive", itemId: "milk", ...meta() }, at(200)));
    assert.deepEqual(statuses(bought), { Milk: "archived", Eggs: "active" });
    assert.equal(bought.items[0].archived_at, at(200));
  });

  test("restore puts the item back at the given place with an amount of at least 1", () => {
    const base = payload([item("milk", "Milk", { status: "archived", amount: 0, archived_at: at(3) })]);
    const result = applyMutation(base, mutation({ kind: "restore", itemId: "milk", sortIndex: 12, ...meta() }));

    assert.equal(result.items[0].status, "active");
    assert.equal(result.items[0].archived_at, null);
    assert.equal(result.items[0].sort_index, 12);
    assert.equal(result.items[0].amount, 1);
  });

  test("setAmount mirrors set_list_item_amount_with_session", () => {
    const base = payload([milk, item("bread", "Bread", { status: "archived", amount: 0, sort_index: 3 })]);

    const zero = applyMutation(base, mutation({ kind: "setAmount", itemId: "milk", amount: 0, sortIndex: 9, ...meta() }));
    assert.equal(zero.items[0].status, "archived");
    assert.equal(zero.items[0].amount, 0);

    const more = applyMutation(base, mutation({ kind: "setAmount", itemId: "milk", amount: 3, sortIndex: 9, ...meta() }));
    assert.equal(more.items[0].status, "active");
    assert.equal(more.items[0].amount, 3);
    assert.equal(more.items[0].sort_index, 1, "an active item keeps its place");

    const revived = applyMutation(base, mutation({ kind: "setAmount", itemId: "bread", amount: 2, sortIndex: 9, ...meta() }));
    assert.equal(revived.items[1].status, "active");
    assert.equal(revived.items[1].sort_index, 9, "a revived item goes to the given place");
  });

  test("finishing shopping files the cart as bought and leaves shopping mode", () => {
    const base = payload(
      [milk, item("eggs", "Eggs", { status: "in_cart" }), item("bread", "Bread", { status: "in_cart" })],
      { list: { ...payload([]).list, shopping_mode_enabled: true } },
    );
    const result = applyMutation(base, mutation({ kind: "finishShopping", listId: LIST_ID, ...meta() }));

    assert.deepEqual(statuses(result), { Milk: "active", Eggs: "archived", Bread: "archived" });
    assert.equal(result.list.shopping_mode_enabled, false);
  });

  test("restoreAll brings back the most recently bought first, after the current last item", () => {
    const base = payload([
      item("milk", "Milk", { sort_index: 5 }),
      item("eggs", "Eggs", { sort_index: 1, status: "archived", archived_at: at(10) }),
      item("bread", "Bread", { sort_index: 2, status: "archived", archived_at: at(30) }),
      item("rice", "Rice", { sort_index: 3, status: "archived", archived_at: at(20), amount: 0 }),
    ]);
    const result = applyMutation(base, mutation({ kind: "restoreAll", listId: LIST_ID, ...meta() }));

    assert.deepEqual(
      result.items.map((entry) => [entry.name, entry.sort_index, entry.status]),
      [
        ["Milk", 5, "active"],
        ["Bread", 6, "active"],
        ["Rice", 7, "active"],
        ["Eggs", 8, "active"],
      ],
    );
    assert.equal(result.items.find((entry) => entry.id === "rice")?.amount, 1);
  });

  test("clearing AI categories keeps the ones picked by hand", () => {
    const base = payload([
      item("milk", "Milk", { category: "dairy", category_source: "ai" }),
      item("eggs", "Eggs", { category: "dairy", category_source: "manual" }),
    ]);
    const result = applyMutation(base, mutation({ kind: "clearAiCategories" }));

    assert.deepEqual(
      result.items.map((entry) => [entry.name, entry.category]),
      [
        ["Milk", null],
        ["Eggs", "dairy"],
      ],
    );
  });

  test("mutationItemId names the single item a change targets", () => {
    assert.equal(mutationItemId(mutation({ kind: "archive", itemId: "milk", ...meta() })), "milk");
    assert.equal(mutationItemId(mutation({ kind: "archiveAll", listId: LIST_ID, ...meta() })), null);
  });
});
