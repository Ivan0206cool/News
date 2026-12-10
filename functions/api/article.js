// Cloudflare Pages Function：GET /api/article?url=<新聞網址>
// 抓取文章並回傳純文字段落，讓網站可以在 App 內「閱讀全文」。
// 只接受 lib/extract.js 名單內的新聞網站；文章不會被儲存，只在 Cloudflare 邊緣快取 1 小時。
//
// 新聞內容有版權，所以只限網站擁有者使用：請求必須帶 X-Reader-Key 標頭，
// 且等於 Cloudflare Pages 的環境變數 READER_KEY（由 GitHub Actions 從 secrets 設定）。
// 沒設定 READER_KEY 時一律拒絕。

import { extractArticle, isAllowed } from "../../lib/extract.js";

const USER_AGENT = "Mozilla/5.0 (compatible; NewsAggregatorReader/1.0; +https://news-aggregator-cjk.pages.dev)";
const MAX_HTML = 3 * 1024 * 1024;
const CACHE_SECONDS = 3600;

function json(data, status = 200, cacheControl = "no-store") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl
    }
  });
}

// 固定時間比較，避免從回應時間猜出密碼
function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export async function onRequestGet({ request, env, waitUntil }) {
  const expected = env.READER_KEY || "";
  const given = request.headers.get("x-reader-key") || "";
  if (!expected) {
    return json({ error: "not_configured", message: "網站尚未設定閱讀密碼" }, 503);
  }
  if (!safeEqual(given, expected)) {
    return json({ error: "unauthorized", message: "閱讀全文只限網站擁有者使用" }, 401);
  }

  const target = new URL(request.url).searchParams.get("url") || "";
  if (!isAllowed(target)) {
    return json({ error: "not_allowed", message: "這個網站不支援閱讀全文" }, 400);
  }

  // 邊緣快取以網址為鍵，但只有通過密碼檢查才會讀到；回給瀏覽器的一律標成 private
  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url).toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return json(await cached.json(), 200, `private, max-age=${CACHE_SECONDS}`);

  let res;
  try {
    res = await fetch(target, {
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
      redirect: "follow"
    });
  } catch (err) {
    return json({ error: "fetch_failed", message: "無法連線到新聞網站" }, 502);
  }

  if (!res.ok) {
    return json({ error: "upstream", status: res.status, message: "新聞網站拒絕或找不到這篇文章（" + res.status + "）" }, 502);
  }
  if (!isAllowed(res.url || target)) {
    return json({ error: "not_allowed", message: "文章被轉址到不支援的網站" }, 400);
  }

  let html = await res.text();
  if (html.length > MAX_HTML) html = html.slice(0, MAX_HTML);

  const article = extractArticle(html, res.url || target);
  if (article.paragraphs.length < 2) {
    return json({ error: "no_content", message: "擷取不到這篇文章的內文" }, 422);
  }

  waitUntil(cache.put(cacheKey, json(article, 200, `public, max-age=${CACHE_SECONDS}`)));
  return json(article, 200, `private, max-age=${CACHE_SECONDS}`);
}
