// 從新聞網頁 HTML 擷取標題與內文段落（純文字）。
// 不用解析整棵 DOM：先依網站找出內文所在的區塊，再取出其中的 <p> 段落。

// 允許擷取的網站（避免被當成任意網址的代理伺服器）。
// The Guardian 明確拒絕自動程式讀取，所以不在名單內；docs/learn.js 的 READER_HOSTS 要跟這裡一致。
export const ALLOWED_HOSTS = [
  "bbc.co.uk",
  "bbc.com",
  "npr.org",
  "aljazeera.com",
  "dw.com",
  "taipeitimes.com",
  "newsinlevels.com"
];

export function isAllowed(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return ALLOWED_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith("." + h));
  } catch {
    return false;
  }
}

// 各網站內文區塊的開頭標記（找不到時用整頁）
const START_MARKERS = [
  [/bbc\.(co\.uk|com)$/, /<article[\s>]/i],
  [/npr\.org$/, /<div[^>]+id="storytext"/i],
  [/aljazeera\.com$/, /<div[^>]+class="[^"]*wysiwyg/i],
  [/dw\.com$/, /<div[^>]+class="[^"]*rich-text/i],
  [/taipeitimes\.com$/, /<div[^>]+class="[^"]*archives/i],
  [/newsinlevels\.com$/, /<div[^>]+id="nContent"/i]
];

// 內文結束後常見的區塊，遇到就截斷
const END_MARKERS = [
  /<div[^>]+(class|id)="[^"]*(related|recommend|newsletter|comments?-|most-popular|more-on|share-tools|article-footer)/i,
  /<footer[\s>]/i,
  /<div[^>]+(class|id)="(fbsbox|right_blake)"/i   // Taipei Times：內文後的分享區與熱門新聞
];

const DROP_BLOCKS = /<(script|style|noscript|svg|figure|figcaption|aside|nav|form|button|template)\b[\s\S]*?<\/\1>/gi;

const BOILERPLATE = [
  /^(sign up|subscribe|follow us|follow (the )?bbc|read more|click here|advertisement|related:|copyright|©)/i,
  /all rights reserved/i,
  /^(photo|image|video|getty images|reuters|ap photo)[:\s]/i,
  /cookie/i,
  /download the app/i,
  /^you can (also )?(watch|listen|read)/i,
  /newsletter/i,
  /news in levels is designed/i
];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…" };

export function decode(text) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

function clean(fragment) {
  return decode(fragment.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function metaContent(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)="${prop}"[^>]+content="([^"]*)"`, "i");
  const re2 = new RegExp(`<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${prop}"`, "i");
  const m = html.match(re) || html.match(re2);
  return m ? clean(m[1]) : "";
}

export function extractArticle(html, url) {
  const host = new URL(url).hostname;
  let body = html;

  for (const [hostRe, marker] of START_MARKERS) {
    if (hostRe.test(host)) {
      const m = marker.exec(body);
      if (m) body = body.slice(m.index);
      break;
    }
  }
  for (const end of END_MARKERS) {
    const m = end.exec(body);
    if (m && m.index > 2000) body = body.slice(0, m.index);
  }
  body = body.replace(DROP_BLOCKS, " ");

  const paragraphs = [];
  const seen = new Set();
  const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRe.exec(body)) !== null) {
    const text = clean(m[1]);
    if (text.length < 40 && !/[.!?"”]$/.test(text)) continue;
    if (text.length < 15) continue;
    if (BOILERPLATE.some((re) => re.test(text))) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    paragraphs.push(text);
  }

  const title =
    metaContent(html, "og:title") ||
    clean((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "");

  return { title, paragraphs, url };
}
