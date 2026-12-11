"""抓取 feeds.json 裡的所有 RSS / Atom 來源，合併成 docs/data/news.json。

只用 Python 標準函式庫，不需要安裝任何套件：
    python scripts/fetch_news.py
"""

from __future__ import annotations

import html
import json
import re
import shutil
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FEEDS_FILE = ROOT / "feeds.json"
OUTPUT_FILE = ROOT / "docs" / "data" / "news.json"

USER_AGENT = "Mozilla/5.0 (compatible; NewsAggregator/1.0)"
TIMEOUT = 20          # 每個來源的逾時秒數
KEEP_HOURS = 72       # 保留多久以內的新聞
MAX_ITEMS = 1500      # news.json 最多保留幾則新聞（不含下面的長文分類）
# 科普、文章這類長文更新慢、也不會過時，保留比較久，且不計入 MAX_ITEMS
LONG_FORM = {"科普", "文章"}
KEEP_DAYS_LONG_FORM = 30
SUMMARY_LEN = 150     # 中文摘要最多幾個字
SUMMARY_LEN_EN = 320  # 英文摘要最多幾個字元（英文同樣內容需要比較多字元）

# 仍然完整驗證憑證，只是關掉 Python 3.13 新增的「嚴格模式」，
# 因為有些新聞網站（例如公視）的憑證少了 Subject Key Identifier 欄位。
SSL_CONTEXT = ssl.create_default_context()
SSL_CONTEXT.verify_flags &= ~getattr(ssl, "VERIFY_X509_STRICT", 0)

TAG_RE = re.compile(r"<[^>]+>")
IMG_RE = re.compile(r"<img[^>]+src=[\"']([^\"']+)[\"']", re.I)
SPACE_RE = re.compile(r"\s+")
LEVEL_RE = re.compile(r"\s*[–—-]\s*level\s*(\d)\s*$", re.I)        # News in Levels 標題結尾
LEADING_STAMP_RE = re.compile(r"^\d{1,2}-\d{1,2}-\d{4}\s+\d{1,2}:\d{2}\s+")  # 摘要開頭的日期
WP_FOOTER_RE = re.compile(r"\s*The post .+ appeared first on .+$")             # WordPress 摘要結尾的固定句
DATE_ONLY_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})")
TAIWAN_TZ = timezone(timedelta(hours=8))


def local(tag: str) -> str:
    """去掉 XML namespace，例如 {http://...}content -> content。"""
    return tag.rsplit("}", 1)[-1]


def child(el: ET.Element, name: str) -> ET.Element | None:
    for c in el:
        if local(c.tag) == name:
            return c
    return None


def text_of(el: ET.Element, *names: str) -> str:
    for name in names:
        c = child(el, name)
        if c is not None and (c.text or "").strip():
            return c.text.strip()
    return ""


def clean_text(raw: str, limit: int = SUMMARY_LEN) -> str:
    text = html.unescape(TAG_RE.sub(" ", raw or ""))
    text = SPACE_RE.sub(" ", text).strip()
    text = text.replace("[…]", "").replace("[...]", "").strip()
    text = LEADING_STAMP_RE.sub("", text)
    text = WP_FOOTER_RE.sub("", text)
    if len(text) > limit:
        cut = text[:limit]
        if " " in cut and limit == SUMMARY_LEN_EN:
            cut = cut.rsplit(" ", 1)[0]  # 英文不要從單字中間切斷
        text = cut.rstrip() + "…"
    return text


def parse_date(value: str) -> datetime | None:
    value = (value or "").strip()
    if not value:
        return None
    try:
        dt = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def is_http(url: str) -> bool:
    return url.startswith("http://") or url.startswith("https://")


def find_image(item: ET.Element, *html_blobs: str) -> str:
    for c in item.iter():
        name = local(c.tag)
        if name in ("content", "thumbnail") and c.get("url"):
            medium = c.get("medium", "image")
            ctype = c.get("type", "image/")
            if medium == "image" or ctype.startswith("image/"):
                return c.get("url")
        if name == "enclosure" and c.get("type", "").startswith("image/"):
            return c.get("url", "")
    for blob in html_blobs:
        m = IMG_RE.search(blob or "")
        if m:
            return html.unescape(m.group(1))
    return ""


def parse_feed(data: bytes, feed: dict, fetched_at: datetime) -> list[dict]:
    root = ET.fromstring(data.lstrip())  # 有些網站（例如 CASE 報科學）在 XML 宣告前多了空行
    items = [el for el in root.iter() if local(el.tag) in ("item", "entry")]
    lang = feed.get("lang", "zh")
    summary_len = SUMMARY_LEN_EN if lang == "en" else SUMMARY_LEN
    results = []
    for index, it in enumerate(items):
        title = clean_text(text_of(it, "title"), limit=1000)

        link = text_of(it, "link")
        if not link:  # Atom: <link rel="alternate" href="..."/>
            for c in it:
                if local(c.tag) == "link" and c.get("rel", "alternate") == "alternate":
                    link = c.get("href", "")
                    break
        if not link:
            guid = text_of(it, "guid", "id")
            link = guid if is_http(guid) else ""
        link = link.strip()

        if not title or not is_http(link):
            continue

        desc_raw = text_of(it, "description", "summary")
        content_raw = text_of(it, "encoded", "content")
        date_text = text_of(it, "pubDate", "published", "updated", "date")
        published = parse_date(date_text)
        guessed = published is None or published > fetched_at + timedelta(hours=1)
        if guessed:
            # 日期缺少或格式錯誤（例如 iThome）：先用抓取時間，並依 feed 裡的順序往前錯開幾秒，
            # 之後 main() 會改用這則新聞第一次被抓到的時間
            published = fetched_at - timedelta(seconds=index)
            m = DATE_ONLY_RE.match(date_text)
            if m:  # 至少日期部分可信：不晚於那一天結束（台灣時間）
                try:
                    day_end = datetime(int(m[1]), int(m[2]), int(m[3]), 23, 59, 59, tzinfo=TAIWAN_TZ)
                    published = min(published, day_end.astimezone(timezone.utc))
                except ValueError:
                    pass

        image = find_image(it, content_raw, desc_raw)
        results.append({
            "title": title,
            "link": link,
            "summary": clean_text(desc_raw or content_raw, limit=summary_len),
            "image": image if is_http(image) else "",
            "source": feed["source"],
            "category": feed["category"],
            "lang": lang,
            "published": published.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "_guessed": guessed,
        })
    return merge_levels(results)


def merge_levels(items: list[dict]) -> list[dict]:
    """把同一則新聞的不同難度（標題結尾「– level 1/2/3」）合併成一則，附上 levels 清單。"""
    groups: dict[str, dict] = {}
    out = []
    for item in items:
        m = LEVEL_RE.search(item["title"])
        if not m:
            out.append(item)
            continue
        base = LEVEL_RE.sub("", item["title"])
        level = {"level": int(m.group(1)), "link": item["link"], "summary": item["summary"]}
        if base not in groups:
            groups[base] = dict(item, title=base, levels=[])
            out.append(groups[base])
        groups[base]["levels"].append(level)
    for group in groups.values():
        group["levels"].sort(key=lambda l: l["level"])
        first = group["levels"][0]          # 預設顯示最簡單的程度，連結也以它為準（去重用）
        group["link"], group["summary"] = first["link"], first["summary"]
    return out


def download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=SSL_CONTEXT) as resp:
            return resp.read()
    except urllib.error.HTTPError as exc:
        # 有些網站（例如研之有物）依連線特徵擋掉 Python，但接受 curl，被拒絕時改用 curl 再試一次
        curl = shutil.which("curl")
        if exc.code != 403 or not curl:
            raise
        result = subprocess.run(
            [curl, "-sSfL", "--max-time", str(TIMEOUT), "-A", USER_AGENT, url],
            capture_output=True, timeout=TIMEOUT + 5,
        )
        if result.returncode != 0:
            raise
        return result.stdout


def fetch(feed: dict, fetched_at: datetime) -> tuple[dict, list[dict], str | None]:
    try:
        return feed, parse_feed(download(feed["url"]), feed, fetched_at), None
    except Exception as exc:  # 單一來源失敗不影響其他來源
        return feed, [], f"{type(exc).__name__}: {exc}"


def load_previous() -> list[dict]:
    try:
        return json.loads(OUTPUT_FILE.read_text(encoding="utf-8")).get("items", [])
    except (OSError, ValueError):
        return []


def main() -> int:
    feeds = json.loads(FEEDS_FILE.read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc)

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda f: fetch(f, now), feeds))

    previous = {i.get("link", ""): i for i in load_previous()}
    merged: dict[str, dict] = {}
    failed = 0
    # feeds.json 的順序決定同一則新聞重複時保留哪個分類，越前面越優先
    for feed, items, error in results:
        if error:
            failed += 1
            print(f"[失敗] {feed['source']} {feed['category']}: {error}", file=sys.stderr)
        else:
            print(f"[成功] {feed['source']} {feed['category']}: {len(items)} 則")
        for item in items:
            guessed = item.pop("_guessed")
            old = previous.get(item["link"])
            if guessed and old and old.get("published"):
                item["published"] = old["published"]  # 沿用第一次抓到的時間
            merged.setdefault(item["link"], item)

    # 保留上次抓到、這次沒出現的新聞，避免某個來源暫時失敗時整批消失
    for link, item in previous.items():
        merged.setdefault(link, item)

    def since(delta: timedelta) -> str:
        return (now - delta).strftime("%Y-%m-%dT%H:%M:%SZ")

    news_cutoff = since(timedelta(hours=KEEP_HOURS))
    long_cutoff = since(timedelta(days=KEEP_DAYS_LONG_FORM))
    news, long_form = [], []
    for i in merged.values():
        if not i.get("link"):
            continue
        if i.get("category") in LONG_FORM:
            if i.get("published", "") >= long_cutoff:
                long_form.append(i)
        elif i.get("published", "") >= news_cutoff:
            news.append(i)
    news.sort(key=lambda i: i["published"], reverse=True)
    items = news[:MAX_ITEMS] + long_form
    items.sort(key=lambda i: i["published"], reverse=True)

    if failed == len(feeds):
        print("所有來源都失敗，不更新 news.json", file=sys.stderr)
        return 1

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    payload = {"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "count": len(items), "items": items}
    OUTPUT_FILE.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：共 {len(items)} 則，{failed} 個來源失敗 -> {OUTPUT_FILE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
