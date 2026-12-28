/* Baddie PWA service worker — app shell only.
   Never caches API responses, video/media, downloads, or cross-origin content.
   Favorites/history stay in localStorage and are never handled here. */
const VERSION = "baddie-shell-v3";
const SHELL_CACHE = VERSION + "-shell";
const STATIC_CACHE = VERSION + "-static";
const SHELL = [
  "/", "/index.html", "/search.html", "/categories.html", "/watch.html",
  "/favorites.html", "/history.html", "/batch.html", "/about.html",
  "/privacy.html", "/terms.html", "/dmca.html", "/offline.html", "/offline",
  "/assets/app.css?v=20261228-reliable1", "/assets/app.js?v=20261228-reliable1", "/manifest.webmanifest",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png", "/icons/favicon-64.png", "/favicon.ico"
];
const STATIC_PATHS = new Set(SHELL.map((u) => new URL(u, self.location.origin).pathname));
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)));
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("baddie-") && k !== SHELL_CACHE && k !== STATIC_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
function isBypass(url, request) {
  if (request.method !== "GET") return true;
  if (request.headers.has("range")) return true;
  if (url.origin !== self.location.origin) return true; // API, media, images, CDN
  if (url.pathname.startsWith("/api/")) return true;
  if (/\.(mp4|m4v|webm|mov|m3u8|ts|mp3|zip)$/i.test(url.pathname)) return true;
  return false;
}
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (isBypass(url, event.request)) return; // network only, never cached
  if (event.request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(event.request);
        const copy = fresh.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(event.request, copy)).catch(() => {});
        return fresh;
      } catch {
        const cached = await caches.match(event.request, { ignoreSearch: true });
        return cached || caches.match("/offline.html");
      }
    })());
    return;
  }
  if (STATIC_PATHS.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(event.request);
      const network = fetch(event.request).then((res) => {
        if (res.ok) cache.put(event.request, res.clone()).catch(() => {});
        return res;
      }).catch(() => cached);
      return cached || network;
    })());
  }
  // Everything else same-origin: network only.
});
