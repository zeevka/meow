const STATIC_CACHE = "meow-static-v1";
const DOCS_CACHE = "meow-docs-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE && key !== DOCS_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "purge-docs") {
    event.waitUntil(caches.delete(DOCS_CACHE));
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Content-hashed build output: safe to cache forever, cache-first.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
            return response;
          }),
      ),
    );
    return;
  }

  // Never intercept the API: react-query + IndexedDB already own offline
  // data, and list content must never be served stale from a cache.
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // Documents: network-first so content is always live when online, with
  // the last-seen copy as an offline fallback so a cold launch still paints.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(DOCS_CACHE).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(
          async () => (await caches.match(request)) ?? (await caches.match("/")),
        ),
    );
  }
});
