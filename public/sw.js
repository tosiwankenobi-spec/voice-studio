/* Vocalis PWA service worker.
   Privacy rule: cache only the public offline shell and same-origin static assets.
   Never cache navigations, auth, API/server functions, checkout, private projects,
   signed media, Stripe, ElevenLabs, or any cross-origin response. */
const CACHE = "vocalis-static-v1";
const SHELL = [
  "/offline.html",
  "/manifest.webmanifest",
  "/favicon.png",
  "/icon-192.png",
  "/icon-512.png",
];
const NEVER_CACHE = [
  "/api/",
  "/auth",
  "/checkout",
  "/pricing",
  "/library",
  "/voices",
  "/usage",
  "/brand",
  "/pronunciations",
  "/review/",
];
const STATIC_PATH =
  /^\/(?:assets\/|icon-(?:192|512)\.png$|favicon\.png$|manifest\.webmanifest$|offline\.html$)/;
const STATIC_EXT = /\.(?:css|js|mjs|png|jpe?g|webp|avif|svg|ico|woff2?)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER_CACHE.some((path) => url.pathname === path || url.pathname.startsWith(path))) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/offline.html")));
    return;
  }
  const cacheable =
    STATIC_PATH.test(url.pathname) ||
    (url.pathname.startsWith("/assets/") && STATIC_EXT.test(url.pathname));
  if (!cacheable) return;
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});

/* Web Push: payload text is fixed server-side; parse defensively and only
   ever open same-origin Vocalis routes. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const title =
    typeof payload.title === "string" && payload.title ? payload.title.slice(0, 80) : "Vocalis";
  const body =
    typeof payload.body === "string" && payload.body
      ? payload.body.slice(0, 160)
      : "Your finished work is ready in Vocalis.";
  const url =
    typeof payload.url === "string" && payload.url.startsWith("/") && !payload.url.startsWith("//")
      ? payload.url
      : "/";
  const tag = typeof payload.tag === "string" ? payload.tag.slice(0, 40) : "vocalis";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          if ("navigate" in client) client.navigate(url).catch(() => undefined);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
