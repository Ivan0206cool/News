// Cloudflare Pages Function：GET /api/article?url=<英文新聞網址>
// 抓取文章並回傳純文字段落，讓網站可以在 App 內「閱讀全文」並逐字查詢。
// 只接受 lib/extract.js 名單內的新聞網站；文章不會被儲存，只在 Cloudflare 邊緣快取 1 小時。

import { extractArticle, isAllowed } from "../../lib/extract.js";

const USER_AGENT = "Mozilla/5.0 (compatible; NewsAggregatorReader/1.0; +https://news-aggregator-cjk.pages.dev)";
const MAX_HTML = 3 * 1024 * 1024;
const CACHE_SECONDS = 3600;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? `public, max-age=${CACHE_SECONDS}` : "no-store",
      ...extraHeaders
    }
  });
}

export async function onRequestGet({ request, waitUntil }) {
  const target = new URL(request.url).searchParams.get("url") || "";
  if (!isAllowed(target)) {
    return json({ error: "not_allowed", message: "這個網站不支援閱讀全文" }, 400);
  }

  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url).toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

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

  const response = json(article);
  waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}
