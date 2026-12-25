import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

import { ApiError, apiJson, classifyError, kindForStatus, readJson } from "@/lib/http";

describe("classifyError", () => {
  test("every browser's way of saying the connection failed is a network error", () => {
    assert.equal(classifyError(new TypeError("Failed to fetch")), "network"); // Chrome
    assert.equal(classifyError(new TypeError("Load failed")), "network"); // Safari / iOS
    assert.equal(classifyError(new TypeError("NetworkError when attempting to fetch resource.")), "network"); // Firefox
    assert.equal(classifyError(new DOMException("aborted", "AbortError")), "network");
    assert.equal(classifyError(new DOMException("timed out", "TimeoutError")), "network");
  });

  test("an unexpected error is retried like a server fault, not dropped", () => {
    assert.equal(classifyError(new Error("something odd")), "server");
    assert.equal(classifyError("a string"), "server");
  });

  test("HTTP statuses map to what retrying can fix", () => {
    assert.equal(kindForStatus(401), "auth");
    assert.equal(kindForStatus(0), "network");
    assert.equal(kindForStatus(408), "network");
    assert.equal(kindForStatus(429), "server");
    assert.equal(kindForStatus(500), "server");
    assert.equal(kindForStatus(502), "server");
    assert.equal(kindForStatus(503), "server");
    for (const status of [400, 403, 404, 409, 422]) {
      assert.equal(kindForStatus(status), "rejected", String(status));
    }
  });
});

describe("readJson", () => {
  test("uses the API's own error message and keeps the status", async () => {
    const response = new Response(JSON.stringify({ error: "Item not found", code: "P0001" }), { status: 404 });
    await assert.rejects(readJson(response), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.message, "Item not found");
      assert.equal(error.status, 404);
      assert.equal(error.kind, "rejected");
      assert.equal(error.code, "P0001");
      return true;
    });
  });

  test("a non-JSON page with status 200 (shop Wi-Fi login) counts as no connection", async () => {
    const response = new Response("<html>Please log in to the Wi-Fi</html>", { status: 200 });
    await assert.rejects(readJson(response), (error: unknown) => error instanceof ApiError && error.kind === "network");
  });

  test("an HTML error page from a proxy keeps its status", async () => {
    const response = new Response("<html>Bad gateway</html>", { status: 502 });
    await assert.rejects(readJson(response), (error: unknown) => error instanceof ApiError && error.kind === "server");
  });
});

describe("apiJson", () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("a request that hangs fails as a network error after the timeout", async () => {
    globalThis.fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });

    await assert.rejects(apiJson("/api/slow", { timeoutMs: 20 }), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.kind, "network");
      assert.equal(error.message, "The request timed out");
      return true;
    });
  });

  test("a transport failure becomes a network ApiError", async () => {
    globalThis.fetch = () => Promise.reject(new TypeError("Load failed"));
    await assert.rejects(apiJson("/api/x"), (error: unknown) => error instanceof ApiError && error.kind === "network");
  });

  test("a cancel by the caller is passed through untouched", async () => {
    globalThis.fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const controller = new AbortController();
    const request = apiJson("/api/x", { signal: controller.signal });
    controller.abort();

    await assert.rejects(request, (error: unknown) => error instanceof DOMException && error.name === "AbortError");
  });

  test("never reads from the HTTP cache", async () => {
    let seen: RequestInit | undefined;
    globalThis.fetch = (_input, init) => {
      seen = init;
      return Promise.resolve(new Response("{}", { status: 200 }));
    };

    await apiJson("/api/x");
    assert.equal(seen?.cache, "no-store");
  });
});
