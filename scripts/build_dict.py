"""把 ECDICT 英漢字典轉成網站用的小型繁體中文字典（docs/data/dict/a.json … z.json）。

ECDICT：https://github.com/skywind3000/ECDICT （MIT 授權）

只需要在想更新字典時執行一次，產生的檔案會 commit 進 repo：
    pip install opencc-python-reimplemented
    curl -L -o ecdict.csv https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv
    python scripts/build_dict.py ecdict.csv

每個分檔是一個 JSON 物件：
    "word": [音標, 中文解釋（以 \\n 分隔詞性）, 詞頻排名（0 = 未知）]
    "left": ["left", "...", 771, "leave"]   ← 本身有解釋、同時也是變化形時，第 4 項是原形
    "went": "go"                            ← 只是變化形，指向原形

另外輸出 easy.json：常用字（含變化形）清單，網頁用它判斷哪些字要標成難字。
"""

from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

from opencc import OpenCC

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "dict"

MAX_RANK = 30000     # 收錄詞頻排名在這之內的字
KEEP_TAGS = {"cet4", "cet6", "ky", "toefl", "ielts", "gre"}  # 考試字彙也收錄
EASY_RANK = 3000     # 詞頻排名在這之內算「常用字」，網頁上不會標成難字
MAX_LINES = 3        # 每個字最多幾行解釋
MAX_LINE_LEN = 60

# ECDICT 沒有中文解釋、也沒有標原形的不規則變化，手動補上
EXTRA_FORMS = {"am": "be", "are": "be", "were": "be", "was": "be", "is": "be", "been": "be", "being": "be"}

WORD_RE = re.compile(r"^[a-z]+(?:-[a-z]+)?$")
cc = OpenCC("s2twp")  # 簡體 → 台灣繁體（含用語轉換，例如 软件 → 軟體）


def rank_of(row: dict) -> int:
    values = [int(v) for v in (row["frq"], row["bnc"]) if v and v != "0"]
    return min(values) if values else 0


def clean_translation(text: str) -> str:
    lines = [l.strip() for l in text.replace("\\n", "\n").split("\n") if l.strip()]
    main = [l for l in lines if not l.startswith("[")] or lines  # 優先排除 [网络] [计] 這類補充
    out = []
    for line in main[:MAX_LINES]:
        if len(line) > MAX_LINE_LEN:
            line = line[:MAX_LINE_LEN].rstrip("，,；; ") + "…"
        out.append(line)
    return cc.convert("\n".join(out))


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 1

    entries: dict[str, list] = {}
    forms: dict[str, str] = {}

    with open(sys.argv[1], encoding="utf-8") as f:
        for row in csv.DictReader(f):
            word = row["word"]
            if not WORD_RE.match(word):
                continue
            if not row["translation"].strip():
                # 沒有中文解釋的變化形（exchange 裡有「0:原形」），記下原形就好
                for part in row["exchange"].split("/"):
                    kind, _, lemma = part.partition(":")
                    if kind == "0" and WORD_RE.match(lemma) and lemma != word:
                        forms.setdefault(word, lemma)
                continue
            rank = rank_of(row)
            tags = set(row["tag"].split())
            if not ((0 < rank <= MAX_RANK) or (tags & KEEP_TAGS)):
                continue
            entries[word] = [row["phonetic"], clean_translation(row["translation"]), rank]

            # exchange 欄位：p:過去式/d:過去分詞/i:現在分詞/3:第三人稱/s:複數/r:比較級/t:最高級
            for part in row["exchange"].split("/"):
                kind, _, form = part.partition(":")
                if kind and kind in "pdi3srt" and WORD_RE.match(form) and form != word:
                    forms.setdefault(form, word)

    for form, lemma in EXTRA_FORMS.items():
        forms.setdefault(form, lemma)

    for form, lemma in forms.items():
        if isinstance(entries.get(lemma), str):   # 原形本身也只是變化形時，直接指到最終原形
            lemma = entries[lemma]
        if form in entries:
            entries[form].append(lemma)  # 本身就是字典字（例如 left）時保留自己的解釋，再記下原形
        else:
            entries[form] = lemma

    OUT.mkdir(parents=True, exist_ok=True)
    shards: dict[str, dict] = {}
    for word, value in entries.items():
        shards.setdefault(word[0], {})[word] = value

    total = 0
    for letter, data in sorted(shards.items()):
        path = OUT / f"{letter}.json"
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        path.write_text(text, encoding="utf-8")
        total += len(text.encode("utf-8"))

    easy = {w for w, v in entries.items() if isinstance(v, list) and 0 < v[2] <= EASY_RANK}
    easy |= {w for w, v in entries.items() if isinstance(v, str) and v in easy}
    easy |= {w for w, v in entries.items() if isinstance(v, list) and len(v) == 4 and v[3] in easy}
    easy_text = json.dumps(sorted(easy), separators=(",", ":"))
    (OUT / "easy.json").write_text(easy_text, encoding="utf-8")
    print(f"常用字清單：{len(easy)} 個（{len(easy_text) / 1024:.0f} KB）")

    n_words = sum(1 for v in entries.values() if isinstance(v, list))
    print(f"完成：{n_words} 個字、{len(entries) - n_words} 個變化形，共 {total / 1024 / 1024:.1f} MB -> {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
