// Cloudflare Pages Function：生字本雲端同步
//   GET  /api/vocab              取得雲端的生字本
//   POST /api/vocab {items:[…]}  上傳這台裝置的生字本，與雲端合併後存回，並回傳合併結果
//
// 只限網站擁有者（X-Reader-Key，見 lib/auth.js）。資料存在 KV 綁定 VOCAB_KV 的 "vocab" 鍵。
// 合併規則：以單字為單位，取最後修改時間（u）比較新的版本；刪除的字以 {w, del:1, u} 記錄，
// 這樣在另一台裝置上不會「復活」。刪除紀錄保留 180 天。

import { checkOwner } from "../../lib/auth.js";

const KEY = "vocab";
const MAX_BODY = 2 * 1024 * 1024;
const MAX_ITEMS = 20000;
const TOMBSTONE_DAYS = 180;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function stamp(v) {
  return Number(v.u) || Date.parse(v.added || "") || 0;
}

function valid(v) {
  return v && typeof v === "object" && typeof v.w === "string" && v.w.length > 0 && v.w.length <= 64;
}

function mergeLists(a, b) {
  const map = new Map();
  for (const v of [...a, ...b]) {
    if (!valid(v)) continue;
    const cur = map.get(v.w);
    if (!cur || stamp(v) > stamp(cur)) map.set(v.w, v);
  }
  const cutoff = Date.now() - TOMBSTONE_DAYS * 24 * 60 * 60 * 1000;
  return [...map.values()]
    .filter((v) => !(v.del && stamp(v) < cutoff))
    .sort((x, y) => (Date.parse(y.added || "") || 0) - (Date.parse(x.added || "") || 0));
}

async function load(kv) {
  const stored = await kv.get(KEY, "json");
  return stored && Array.isArray(stored.items) ? stored : { items: [], updated: null };
}

function guard(request, env) {
  const denied = checkOwner(request, env);
  if (denied) return json({ error: denied.error, message: denied.message }, denied.status);
  if (!env.VOCAB_KV) {
    return json({ error: "kv_missing", message: "雲端儲存空間（KV）尚未設定" }, 503);
  }
  return null;
}

export async function onRequestGet({ request, env }) {
  const blocked = guard(request, env);
  if (blocked) return blocked;
  return json(await load(env.VOCAB_KV));
}

export async function onRequestPost({ request, env }) {
  const blocked = guard(request, env);
  if (blocked) return blocked;

  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: "too_large", message: "生字本太大，無法同步" }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad_request", message: "資料格式錯誤" }, 400);
  }
  if (!body || !Array.isArray(body.items) || body.items.length > MAX_ITEMS) {
    return json({ error: "bad_request", message: "資料格式錯誤" }, 400);
  }

  const stored = await load(env.VOCAB_KV);
  const merged = mergeLists(stored.items, body.items);

  // 內容沒變就不寫入（KV 免費方案每天只有 1000 次寫入）
  if (JSON.stringify(merged) === JSON.stringify(stored.items)) {
    return json({ items: merged, updated: stored.updated });
  }
  const updated = new Date().toISOString();
  await env.VOCAB_KV.put(KEY, JSON.stringify({ items: merged, updated }));
  return json({ items: merged, updated });
}
