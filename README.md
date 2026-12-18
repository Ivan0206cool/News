# News：新聞聚合網站

🔗 **網站：<https://news-aggregator-cjk.pages.dev>**

把多家台灣與國際中文媒體的 RSS 整合在同一頁，可依分類、來源篩選，也可以搜尋。

## 功能

- **中文來源**：中央社、自由時報、公視新聞、Yahoo 新聞、ETtoday、BBC 中文、德國之聲、法廣 RFI、科技新報、iThome
- **英文來源**：BBC News、The Guardian、NPR、Al Jazeera、DW English、Taipei Times、News in Levels（英文學習者專用，分 3 個難度）
- **科普**：泛科學、研之有物（中研院）、CASE 報科學（台大）、數學傳播（中研院數學所季刊）、Quanta Magazine（英文）
- **文章**：報導者、換日線、Aeon（英文）
- **分類分頁**：即時、政治、國際、英文、財經、科技、科普、文章、體育、娛樂
- **來源篩選**：點來源標籤可以隱藏或顯示，設定會記在瀏覽器裡
- **搜尋**：即時搜尋標題與摘要，符合的文字會標示出來（按 `/` 可直接跳到搜尋框）
- **深色模式**：預設跟隨系統，也可以手動切換
- **可安裝成 App**：手機「加入主畫面」後有專屬圖示、全螢幕開啟，沒網路時也能看上次讀到的新聞
- **自動更新**：Cloudflare Worker 每 2 小時觸發 GitHub Actions 抓一次新聞；網頁開著時每 10 分鐘重新讀取
- 新聞保留最近 72 小時，科普與文章保留 30 天（數學傳播是季刊，保留 200 天）；某個來源暫時抓不到時，已抓到的內容不會消失

## 用英文新聞學英文

「英文」分頁裡的新聞有這些學習功能：

- **閱讀全文**（需要閱讀密碼）：在 App 內打開整篇英文文章，全文都能逐字查詢、逐段或全文朗讀（The Guardian 和 NPR 不允許擷取，只能開原文）
- **點任何單字查中文**：顯示音標、繁體中文解釋、難度（常用／中級／進階），變化形會自動找到原形（went → go）
- **難字標示**：不在最常用 3000 字裡的單字會加上虛線底線
- **朗讀**：用手機內建的英文語音朗讀，也可以慢速。iPhone 開啟靜音模式時網頁語音不會有聲音
- **單字發音**：優先使用 [Free Dictionary API](https://dictionaryapi.dev/) 的真人錄音，靜音模式也能播放
- **難度切換**：News in Levels 的新聞可以切換 1、2、3 級，選擇會被記住
- **翻譯**：用 Google 翻譯開啟全文的中文版
- **生字本**（右上角 ★）：收藏的單字存在瀏覽器裡，每個字附上
  - 新聞例句：查字時所在的那一句話，連到出處
  - 字典例句：來自 Free Dictionary API
  - 熟練度與下次複習日
- **測驗**：只考今天該複習的字（間隔複習，答對後 1、3、7、14、30 天再考，答錯回到隔天）
  - 🃏 英 → 中：看英文想中文，翻面對答案
  - 🃏 中 → 英：看中文和挖空例句想英文，翻面時會念出單字
  - 🎯 猜字遊戲：看中文意思一次猜一個字母，錯 6 次就輸

### 閱讀筆記（畫重點）

- 在「閱讀全文」畫面選取一段文字（可以跨段落），按 **🖍 畫重點** 就會畫上螢光並收進 **📒 筆記本** 分頁；
  按 **📝 畫重點並加註記** 可以順便寫下想法
- 再打開同一篇文章時，之前畫的重點會自動標出來；中文文章點螢光的地方可以改註記或取消重點
  （英文文章點單字仍是查字典，註記請到筆記本修改）
- 筆記本依文章分組，可以加註記、複製（附出處）、刪除，點標題回到文章並捲到那段重點
- 筆記和生字本一起雲端同步、一起匯出匯入備份

### 生字本與筆記本雲端同步、備份

- **雲端同步**：輸入閱讀密碼的裝置會自動同步生字本與複習紀錄（打開 App、收藏或測驗後 3 秒、切到生字本時）。
  以單字為單位合併，取最後修改的版本；刪除的字會留下紀錄，不會在其他裝置上復活
- **匯出／匯入備份**：生字本頁面可以把整本匯出成 `.json` 檔，或從備份檔匯入（與現有內容合併，不會覆蓋）

雲端資料存在 Cloudflare KV，需要在 Cloudflare 後台設定一次：
1. **Workers & Pages → KV**（或 Storage & Databases → KV）→ 建立命名空間，例如 `news-vocab`
2. **Workers & Pages → news-aggregator → Settings → Bindings** → 新增 **KV namespace**，
   變數名稱 `VOCAB_KV`，選剛才建立的命名空間
3. 重新部署一次（`gh workflow run update-news.yml`）

API 是 `functions/api/vocab.js`，與閱讀全文共用 `lib/auth.js` 的密碼檢查。

字典資料來自 [ECDICT](https://github.com/skywind3000/ECDICT)（MIT 授權），由 `scripts/build_dict.py` 轉成繁體中文，
放在 `docs/data/dict/`，查字時只載入需要的字母分檔。

### 閱讀全文（只限網站擁有者）

新聞內容有版權，所以「閱讀全文」需要閱讀密碼，只給網站擁有者自己使用。其他人只看得到標題、摘要和原文連結。

- 英文新聞：按「📖 閱讀全文」。第一次會要求輸入閱讀密碼，之後手機會記住
- 中文新聞：輸入過密碼後，點標題就會在 App 內打開全文（科技新報、換日線拒絕連線，仍會開原網站；這類文章會標「↗ 原網站」）
- 數學傳播：圖片保留在原位置，公式用 [MathJax](https://www.mathjax.org/) 呈現（只有打開這類文章時才會載入）

設定密碼（只需一次）：

```bash
gh secret set READER_KEY        # 輸入一組自己想的密碼
gh workflow run update-news.yml # 讓部署流程把密碼設定到 Cloudflare
```

運作方式：`functions/api/article.js` 是 Cloudflare Pages Function，檢查 `X-Reader-Key` 標頭等於環境變數
`READER_KEY` 後，才去抓那一篇文章，用 `lib/extract.js` 取出內文段落，並在 Cloudflare 快取 1 小時。文章不會存進 repo。
只接受 `lib/extract.js` 裡 `ALLOWED_HOSTS` 名單內的網站；新增網站時，`docs/learn.js` 的 `READER_HOSTS` 也要一起改。

## 專案結構

```
feeds.json                      新聞來源設定（名稱、分類、RSS 網址）
scripts/fetch_news.py           抓取並合併 RSS，輸出 docs/data/news.json（只用標準函式庫）
scripts/make_icons.py           產生 App 圖示（需要 Pillow）
scripts/build_dict.py           把 ECDICT 轉成繁體中文字典（需要 opencc-python-reimplemented）
promo/                          使用說明圖（不會部署到網站）
functions/api/article.js        閱讀全文 API（Cloudflare Pages Function）
lib/extract.js                  從新聞網頁擷取內文段落
trigger/                        每 2 小時觸發更新新聞的 Cloudflare Worker（Cron Trigger）
docs/                           網站本體（純 HTML / CSS / JS，不需要建置）
  index.html  style.css  app.js
  learn.js                      英文學習功能（查字、朗讀、生字本）
  manifest.webmanifest  sw.js   App 設定與離線快取
  icons/  favicon.svg           圖示
  data/news.json                抓下來的新聞資料
  data/dict/                    英漢字典（a.json … z.json）與常用字清單 easy.json
.github/workflows/update-news.yml     抓新聞並部署網站
.github/workflows/deploy-trigger.yml  部署 trigger/ 的 Worker
```

## 在本機執行

需要 Python 3.9 以上，不用安裝任何套件。

```bash
python scripts/fetch_news.py          # 抓最新新聞
python -m http.server 8000 -d docs    # 啟動本機伺服器
```

然後打開 <http://localhost:8000>。

> 不能直接雙擊打開 `docs/index.html`，因為瀏覽器不允許 `file://` 頁面讀取 `news.json`。

## 部署到 Cloudflare Pages（目前使用）

每次抓完新聞後，用 `wrangler pages deploy` 把 `docs/` 直接上傳到 Cloudflare Pages。
這種直接上傳的方式不佔 Cloudflare 免費方案每月 500 次的建置額度。

只需要設定一次：

1. 登入 [Cloudflare](https://dash.cloudflare.com)，右側欄或網址裡可以找到 **Account ID**
2. 到 **My Profile → API Tokens → Create Token → Create Custom Token**，
   權限加上 **Account → Cloudflare Pages → Edit**，建立後複製 token
3. 在 repo 資料夾執行（會提示你貼上，輸入的內容不會顯示）：
   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```
4. 手動執行一次：`gh workflow run update-news.yml`，或到 **Actions** 分頁按 **Run workflow**

網址：<https://news-aggregator-cjk.pages.dev>（Cloudflare 專案名稱 `news-aggregator`）。
想換專案名稱，到 repo 的 **Settings → Secrets and variables → Actions → Variables** 新增 `CF_PAGES_PROJECT`。

沒設定 secrets 時，workflow 仍會正常更新新聞，只是跳過部署。

### 自動更新（Cloudflare Worker）

GitHub 內建的 `schedule` 排程常延遲或整段跳過，所以改用 `trigger/` 裡的 Cloudflare Worker：
它用 Cron Trigger 每 2 小時（UTC 偶數點的第 7 分鐘）呼叫 GitHub API，執行一次 `update-news.yml`。只需要設定一次：

1. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**：
   Repository access 只選這個 repo，Permissions 的 **Actions** 設為 **Read and write**，建立後複製 token
2. 在 repo 的 **Settings → Secrets and variables → Actions** 新增 secret `NEWS_DISPATCH_TOKEN`，貼上剛才的 token
3. Cloudflare 的 API token（`CLOUDFLARE_API_TOKEN`）要多加 **Account → Workers Scripts → Edit** 權限
   （到 My Profile → API Tokens，編輯原本的 token 即可，token 值不變）
4. 到 **Actions** 分頁執行一次「部署排程觸發器」

之後改 `trigger/` 裡的檔案，推上 GitHub 就會自動重新部署。執行紀錄可以在 Cloudflare 的
**Workers & Pages → news-cron → Logs** 查看。GitHub token 過期時，換新的 secret 後再執行一次「部署排程觸發器」。

> 也可以用 GitHub Pages（Settings → Pages，選 `main` 分支的 `/docs`），但私人 repo 需要 GitHub Pro 等付費方案。

這個 repo 是私人的，GitHub Actions 每月只有 2000 分鐘免費額度（和其他私人 repo 共用）。每次執行約 1 分鐘，每 15 分鐘一次一個月約 3000 分鐘，會超過額度，所以排程是每 2 小時一次（一個月約 400 分鐘）。要調整頻率，改 `trigger/wrangler.toml` 的 `crons`。

## 加到手機主畫面

- **iPhone**：用 Safari 打開網站 → 分享 → 加入主畫面
- **Android**：用 Chrome 打開網站 → ⋮ → 加到主畫面（或「安裝應用程式」）

圖示由 `scripts/make_icons.py` 產生（需要 `pip install pillow`），改完設計後重新執行即可。

## 宣傳圖

`promo/usage-guide.png` 是可以貼到 LINE 等社群的使用說明圖（1080×2160）。
原始檔是 `promo/poster.html`，修改後用 Edge 或 Chrome 的無頭模式截圖即可重新產生：

```bash
msedge --headless=new --hide-scrollbars --window-size=1080,2160 --screenshot=promo/usage-guide.png promo/poster.html
```

`promo/site.png` 是放在手機框裡的網站畫面，`promo/qr.png` 是網址的 QR Code。

## 新增或修改新聞來源

編輯 `feeds.json`，每個來源一行：

```json
{ "source": "媒體名稱", "category": "分類", "url": "RSS 網址" }
```

- 支援 RSS 2.0、RSS 1.0（RDF）和 Atom
- 同一則新聞出現在多個來源時，保留 `feeds.json` 裡**排在前面**的那個分類，所以「即時」這種綜合來源放在最後
- 分類名稱可以自訂；不在預設清單裡的分類會自動加在分頁最後面
- `keep_days` 可以個別指定保留天數（科普、文章預設 30 天，新聞 72 小時）
- 數學傳播沒有 RSS，用 `"type": "mathmedia"` 從網站首頁抓最新一期；標題與摘要裡的 LaTeX 公式會轉成文字，
  完整公式與圖表在「閱讀全文」或官網文章頁

## 授權說明

新聞內容的版權屬於各原始媒體。本站只顯示 RSS 提供的標題、摘要和原文連結。
