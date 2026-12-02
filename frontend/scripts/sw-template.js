const cacheName = "md-fintrack-__BUILD_ID__";
const appFiles = ["__APP_FILES__"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(cacheName).then((cache) => cache.addAll(appFiles)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith("md-fintrack-") && key !== cacheName,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname === "/api" ||
    url.pathname.startsWith("/api/")
  )
    return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(cacheName);
        return (await cache.match("/index.html")) ?? Response.error();
      }),
    );
  } else if (appFiles.includes(url.pathname)) {
    event.respondWith(
      caches.open(cacheName).then(async (cache) => {
        // Build assets are public and identical for every request origin.
        const asset = await cache.match(url.pathname, { ignoreVary: true });
        return asset ?? fetch(request);
      }),
    );
  }
});
