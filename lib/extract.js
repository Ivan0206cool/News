// 從新聞網頁 HTML 擷取標題與內文段落（純文字）。
// 不用解析整棵 DOM：先依網站找出內文所在的區塊，再取出其中的 <p> 段落。

// 允許擷取的網站（避免被當成任意網址的代理伺服器）。
// The Guardian 明確拒絕自動程式讀取、NPR 拒絕 Cloudflare 的連線，所以不在名單內；docs/learn.js 的 READER_HOSTS 要跟這裡一致。
export const ALLOWED_HOSTS = [
  "bbc.co.uk",
  "bbc.com",
  "aljazeera.com",
  "dw.com",
  "taipeitimes.com",
  "newsinlevels.com",
  // 中文
  "cna.com.tw",
  "ltn.com.tw",
  "pts.org.tw",
  "ettoday.net",
  "rfi.fr",
  "ithome.com.tw",
  "tw.news.yahoo.com",
  "tw.stock.yahoo.com",
  "tw.sports.yahoo.com",
  // 科普、文章
  "pansci.asia",
  "research.sinica.edu.tw",
  "case.ntu.edu.tw",
  "twreporter.org",
  "quantamagazine.org",
  "aeon.co",
  "math.sinica.edu.tw"     // 數學傳播（內文含公式與圖片，見 extractMathMedia）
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
  [/aljazeera\.com$/, /<div[^>]+class="[^"]*wysiwyg/i],
  [/dw\.com$/, /<div[^>]+class="[^"]*rich-text/i],
  [/taipeitimes\.com$/, /<div[^>]+class="[^"]*archives/i],
  [/newsinlevels\.com$/, /<div[^>]+id="nContent"/i],
  [/(ltn\.com\.tw|ettoday\.net)$/, /itemprop="articleBody"/i],
  [/yahoo\.com$/, /<div[^>]+class="[^"]*module-article-body/i],
  [/cna\.com\.tw$/, /<div[^>]+class="[^"]*paragraph/i],
  [/quantamagazine\.org$/, /<div[^>]+class=['"][^'"]*show-dropcap/i],
  [/aeon\.co$/, /<div[^>]+class="article-content/i]
];

// 有些網站在內文中間插入「相關文章」或電子報區塊，通用的結束標記會太早截斷，改用網站專屬的結束標記
const HOST_END_MARKERS = [
  [/quantamagazine\.org$/, [/<div[^>]+class=['"]post__footer/i]],
  [/aeon\.co$/, [/<div[^>]+class="group\/card/i]]   // 內文後的相關文章卡片
];

// 內文結束後常見的區塊，遇到就截斷
const END_MARKERS = [
  /<div[^>]+(class|id)="[^"]*(related|recommend|newsletter|comments?-|most-popular|more-on|share-tools|article-footer)/i,
  /<footer[\s>]/i,
  /<div[^>]+(class|id)="(fbsbox|right_blake)"/i,  // Taipei Times：內文後的分享區與熱門新聞
  /<div[^>]+class="et_social_2"/i                  // ETtoday：內文後的分享區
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
  /news in levels is designed/i,
  // 中文網站的宣傳、版權聲明、圖說
  /^[▲▼►▶]/,
  /^（?圖[／/]/,
  /不用抽 ?不用搶|為達最佳瀏覽效果|點我(訂閱|下載)|按讚追蹤|追蹤.{0,10}粉絲(專)?頁/,
  /版權所有|非經授權|著作權聲明|不得轉載/,
  /將 ?Yahoo 設為首選來源/,
  /下載中央社|一手新聞.?APP/i,
  /^發表時間/,
  /擔心錯過重要的資安新聞/,
  /DW中文有Instagram/i,
  /「文里補習班」|賞屋攻略/,
  /^(關鍵字|延伸閱讀|更多新聞|相關新聞|推薦閱讀)[：:]/,
  /您的每一份贊助/,
  /你的支持能幫助《報導者》|《報導者》堅持以非營利/
];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…", middot: "·" };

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

// ---------- 數學傳播：保留 LaTeX 公式（由 App 用 MathJax 呈現）與圖片 ----------
//
// paragraphs 裡除了文字，還會有 { h: 小標題 }、{ img: 圖片網址 }、{ caption: 圖說 }、{ ref: 參考文獻 }，
// 並回傳 math: true 讓 App 知道要渲染公式。

const MM_BLOCK_RE = new RegExp([
  /<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/.source,          // 1 小標題
  /<p\b[^>]*>([\s\S]*?)<\/p>/.source,                  // 2 段落
  /<reff\b[^>]*>([\s\S]*?)<\/reff>/.source,            // 3 參考文獻
  /<img\b[^>]*?src="([^"]+)"[^>]*>/.source,            // 4 圖片
  /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.source,  // 5 圖說
  /(\\begin\{([a-z]+\*?)\}[\s\S]*?\\end\{\7\})/.source, // 6 段落外的多行公式（7 是環境名稱）
  /(\$\$[\s\S]*?\$\$)/.source                          // 8 段落外的獨立公式
].join("|"), "gi");

// 官網用 JavaScript 把引用標記「#」換成文獻編號，這裡沒有執行 JavaScript，直接去掉
const MM_CITE_RE = /(^|\s)#+(?=\s|[。，、,.；;：:)）]|$)/g;

function mmText(fragment) {
  return clean(fragment).replace(MM_CITE_RE, "$1").replace(/\s+([。，、；：])/g, "$1").trim();
}

function extractMathMedia(html, url) {
  const start = html.indexOf('<div class="content w-100">');
  let body = start >= 0 ? html.slice(start) : html;
  const end = body.indexOf("</td>");
  if (end > 0) body = body.slice(0, end);
  body = body.replace(DROP_BLOCKS, (block) => (/^<figure/i.test(block) ? block : " "));

  const paragraphs = [];
  let m;
  MM_BLOCK_RE.lastIndex = 0;
  while ((m = MM_BLOCK_RE.exec(body)) !== null) {
    const [, heading, para, ref, img, caption, env, , display] = m;
    if (heading !== undefined) {
      const text = mmText(heading);
      if (text) paragraphs.push({ h: text });
    } else if (para !== undefined) {
      const text = mmText(para);
      if (text) paragraphs.push(text);
    } else if (ref !== undefined) {
      const text = mmText(ref);
      if (text) paragraphs.push({ ref: text });
    } else if (img !== undefined) {
      const src = new URL(decode(img), url);
      if (src.protocol === "https:" || src.protocol === "http:") paragraphs.push({ img: src.href });
    } else if (caption !== undefined) {
      const text = mmText(caption);
      if (text) paragraphs.push({ caption: text });
    } else {
      paragraphs.push(decode(env || display).trim());
    }
  }

  const title =
    metaContent(html, "og:title") ||
    clean((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/^數學傳播\s*\|\s*/, "");

  return { title, paragraphs, url, math: true };
}

export function extractArticle(html, url) {
  const host = new URL(url).hostname;
  if (/(^|\.)math\.sinica\.edu\.tw$/.test(host)) return extractMathMedia(html, url);
  let body = html;

  for (const [hostRe, marker] of START_MARKERS) {
    if (hostRe.test(host)) {
      const m = marker.exec(body);
      if (m) body = body.slice(m.index);
      break;
    }
  }
  const hostEnds = HOST_END_MARKERS.find(([hostRe]) => hostRe.test(host));
  for (const end of hostEnds ? hostEnds[1] : END_MARKERS) {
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
    const cjk = /[\u4e00-\u9fff]/.test(text);
    if (text.length < (cjk ? 20 : 40) && !/[.!?"”。！？」』]$/.test(text)) continue;
    if (text.length < (cjk ? 8 : 15)) continue;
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
