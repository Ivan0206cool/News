// Service worker：讓網站可以安裝成 App，並在沒有網路時顯示上次讀到的新聞。
// 一律「網路優先」：有網路時永遠拿最新版本，失敗時才用快取，所以不會卡在舊版網頁。

var CACHE = "news-v2";
var SHELL = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "learn.js",
  "data/dict/easy.json",
  "manifest.webmanifest",
  "favicon.svg",
  "icons/icon-192.png",
  "icons/apple-touch-icon.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(SHELL); })
  );
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  var url = new URL(req.url);
  // 只處理本站的 GET；新聞圖片等外部資源交給瀏覽器
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  // news.json 帶有 ?t= 參數防快取，存進快取時統一去掉參數
  var cacheKey = url.pathname.endsWith("/data/news.json") ? url.origin + url.pathname : req;

  event.respondWith(
    fetch(req).then(function (res) {
      if (res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put(cacheKey, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(cacheKey).then(function (hit) {
        if (hit) return hit;
        if (req.mode === "navigate") {
          return caches.match("index.html").then(function (page) { return page || Response.error(); });
        }
        return Response.error();
      });
    })
  );
});
