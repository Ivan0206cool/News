// Cloudflare Pages Function：生字本與閱讀筆記的雲端同步
//   GET  /api/vocab                       取得雲端的生字本與筆記
//   POST /api/vocab {items:[…], notes:[…]} 上傳這台裝置的資料，與雲端合併後存回，並回傳合併結果
//                                         （兩個清單都可以省略，省略的就只回傳雲端的內容）
//
// 只限網站擁有者（X-Reader-Key，見 lib/auth.js）。資料存在 KV 綁定 VOCAB_KV：
//   "vocab" 生字本，每筆以單字 w 為鍵；"notes" 閱讀筆記（畫的重點），每筆以 id 為鍵。
// 合併規則：同一個鍵取最後修改時間（u）比較新的版本；刪除以 {鍵, del:1, u} 記錄，
// 這樣在另一台裝置上不會「復活」。刪除紀錄保留 180 天。

import { checkOwner } from "../../lib/auth.js";

const LISTS = [
  { field: "items", kvKey: "vocab", id: "w" },
  { field: "notes", kvKey: "notes", id: "id" }
];
const MAX_BODY = 4 * 1024 * 1024;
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

function mergeLists(a, b, id) {
  const map = new Map();
  for (const v of [...a, ...b]) {
    if (!v || typeof v !== "object" || typeof v[id] !== "string" || !v[id] || v[id].length > 64) continue;
    const cur = map.get(v[id]);
    if (!cur || stamp(v) > stamp(cur)) map.set(v[id], v);
  }
  const cutoff = Date.now() - TOMBSTONE_DAYS * 24 * 60 * 60 * 1000;
  return [...map.values()]
    .filter((v) => !(v.del && stamp(v) < cutoff))
    .sort((x, y) => (Date.parse(y.added || "") || 0) - (Date.parse(x.added || "") || 0));
}

async function load(kv, kvKey) {
  const stored = await kv.get(kvKey, "json");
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
  const out = {};
  for (const l of LISTS) out[l.field] = (await load(env.VOCAB_KV, l.kvKey)).items;
  return json(out);
}

export async function onRequestPost({ request, env }) {
  const blocked = guard(request, env);
  if (blocked) return blocked;

  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: "too_large", message: "資料太大，無法同步" }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad_request", message: "資料格式錯誤" }, 400);
  }
  if (!body || typeof body !== "object") return json({ error: "bad_request", message: "資料格式錯誤" }, 400);
  for (const l of LISTS) {
    const list = body[l.field];
    if (list !== undefined && (!Array.isArray(list) || list.length > MAX_ITEMS)) {
      return json({ error: "bad_request", message: "資料格式錯誤" }, 400);
    }
  }

  const out = {};
  for (const l of LISTS) {
    const stored = await load(env.VOCAB_KV, l.kvKey);
    const merged = mergeLists(stored.items, body[l.field] || [], l.id);
    out[l.field] = merged;
    // 內容沒變就不寫入（KV 免費方案每天只有 1000 次寫入）
    if (JSON.stringify(merged) !== JSON.stringify(stored.items)) {
      await env.VOCAB_KV.put(l.kvKey, JSON.stringify({ items: merged, updated: new Date().toISOString() }));
    }
  }
  return json(out);
}
