// 網站擁有者驗證：請求的 X-Reader-Key 標頭必須等於 Cloudflare Pages 環境變數 READER_KEY。
// 回傳 null 表示通過；否則回傳應該送出的錯誤（status 與訊息）。

export function checkOwner(request, env) {
  const expected = env.READER_KEY || "";
  const given = request.headers.get("x-reader-key") || "";
  if (!expected) {
    return { status: 503, error: "not_configured", message: "網站尚未設定閱讀密碼" };
  }
  if (!safeEqual(given, expected)) {
    return { status: 401, error: "unauthorized", message: "只限網站擁有者使用，請確認閱讀密碼" };
  }
  return null;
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
