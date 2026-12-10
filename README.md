# News：新聞聚合網站

把多家台灣與國際中文媒體的 RSS 整合在同一頁，可依分類、來源篩選，也可以搜尋。

## 功能

- **17 個來源**：中央社、自由時報、公視新聞、Yahoo 新聞、ETtoday、BBC 中文、德國之聲、法廣 RFI、科技新報、iThome
- **分類分頁**：即時、政治、國際、財經、科技、體育、娛樂
- **來源篩選**：點來源標籤可以隱藏或顯示，設定會記在瀏覽器裡
- **搜尋**：即時搜尋標題與摘要，符合的文字會標示出來（按 `/` 可直接跳到搜尋框）
- **深色模式**：預設跟隨系統，也可以手動切換
- **自動更新**：GitHub Actions 每小時抓一次新聞；網頁開著時每 10 分鐘重新讀取
- 保留最近 72 小時的新聞，某個來源暫時抓不到時，已抓到的新聞不會消失

## 專案結構

```
feeds.json                      新聞來源設定（名稱、分類、RSS 網址）
scripts/fetch_news.py           抓取並合併 RSS，輸出 docs/data/news.json（只用標準函式庫）
docs/                           網站本體（純 HTML / CSS / JS，不需要建置）
  index.html  style.css  app.js
  data/news.json                抓下來的新聞資料
.github/workflows/update-news.yml  每小時自動更新新聞
```

## 在本機執行

需要 Python 3.9 以上，不用安裝任何套件。

```bash
python scripts/fetch_news.py          # 抓最新新聞
python -m http.server 8000 -d docs    # 啟動本機伺服器
```

然後打開 <http://localhost:8000>。

> 不能直接雙擊打開 `docs/index.html`，因為瀏覽器不允許 `file://` 頁面讀取 `news.json`。

## 部署到 GitHub Pages

1. 到 repo 的 **Settings → Pages**
2. **Source** 選 **Deploy from a branch**，Branch 選 `main`，資料夾選 `/docs`，按 Save
3. 到 **Actions** 分頁，選「更新新聞」→ **Run workflow**，先手動跑一次

> GitHub Pages 用在**私人 repo** 需要 GitHub Pro 等付費方案。免費帳號要把 repo 改成公開，或改用其他靜態網站平台（例如 Cloudflare Pages、Netlify），發佈目錄設成 `docs`。

GitHub Actions 在私人 repo 每月有 2000 分鐘免費額度，每小時跑一次大約用掉 720 分鐘。

## 新增或修改新聞來源

編輯 `feeds.json`，每個來源一行：

```json
{ "source": "媒體名稱", "category": "分類", "url": "RSS 網址" }
```

- 支援 RSS 2.0、RSS 1.0（RDF）和 Atom
- 同一則新聞出現在多個來源時，保留 `feeds.json` 裡**排在前面**的那個分類，所以「即時」這種綜合來源放在最後
- 分類名稱可以自訂；不在預設清單裡的分類會自動加在分頁最後面

## 授權說明

新聞內容的版權屬於各原始媒體。本站只顯示 RSS 提供的標題、摘要和原文連結。
