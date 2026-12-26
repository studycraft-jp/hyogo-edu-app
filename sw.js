/* オフライン対応 Service Worker
 * 更新時は CACHE_VERSION を上げることで古いキャッシュを破棄し、利用者に更新を通知する
 */
const CACHE_VERSION = "hyogo-edu-v18";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/style.css",
  "./js/app.js",
  "./js/yomu.js",
  "./data/yomu.js",
  "./data/subjects.js",
  "./data/cards-kihonho.js",
  "./data/cards-other-laws.js",
  "./data/questions-law.js",
  "./data/common.js",
  "./data/kihonho-sets.js",
  "./data/gakushiki.js",
  "./data/gakushiki-2.js",
  "./data/setsumei.js",
  "./data/principle.js",
  "./data/psych.js",
  "./data/history.js",
  "./data/elem-ja.js",
  "./data/elem-math.js",
  "./data/elem-sci.js",
  "./data/elem-soc.js",
  "./data/gen-info.js",
  "./data/hyogo.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(PRECACHE_URLS.map((u) => new Request(u, { cache: "reload" }))))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request, { cacheName: CACHE_VERSION }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});
