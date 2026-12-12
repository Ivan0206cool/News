// 英文學習功能：點單字查中文、難字標示、朗讀、難度切換、生字本。
// 由 app.js 呼叫：Learn.init(helpers)、Learn.renderCard(item, query)、Learn.renderVocab(container)
(function () {
  "use strict";

  var DICT_URL = "data/dict/";
  var VOCAB_KEY = "vocab";
  var LEVEL_KEY = "englishLevel";
  var WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
  var ARTICLE_API = "api/article?url=";
  var READER_KEY = "readerKey";
  // 可以在 App 內閱讀全文的網站，要跟 lib/extract.js 的 ALLOWED_HOSTS 一致
  var READER_HOSTS = ["bbc.co.uk", "bbc.com", "aljazeera.com", "dw.com", "taipeitimes.com", "newsinlevels.com",
    "cna.com.tw", "ltn.com.tw", "pts.org.tw", "ettoday.net", "rfi.fr", "ithome.com.tw",
    "tw.news.yahoo.com", "tw.stock.yahoo.com", "tw.sports.yahoo.com",
    "pansci.asia", "research.sinica.edu.tw", "case.ntu.edu.tw", "twreporter.org", "quantamagazine.org", "aeon.co",
    "math.sinica.edu.tw"];
  // 有公式的文章（數學傳播）才載入 MathJax，跟官網用同一個主要版本
  var MATHJAX_SRC = "https://cdn.jsdelivr.net/npm/mathjax@4/tex-mml-chtml.js";

  var h;                 // app.js 提供的工具函式 { el, timeAgo, fullTime, isHttp }
  var shards = {};       // 已載入的字典分檔：letter -> Promise<object>
  var easyWords = null;  // 常用字 Set
  var speaking = null;   // 正在朗讀的按鈕

  // ---------- 字典 ----------

  function loadShard(letter) {
    if (!shards[letter]) {
      shards[letter] = fetch(DICT_URL + letter + ".json")
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .catch(function () { delete shards[letter]; return {}; });
    }
    return shards[letter];
  }

  function loadEasy() {
    if (easyWords) return Promise.resolve(easyWords);
    return fetch(DICT_URL + "easy.json")
      .then(function (r) { return r.json(); })
      .then(function (list) { easyWords = new Set(list); return easyWords; })
      .catch(function () { return new Set(); });
  }

  function rawGet(word) {
    if (!/^[a-z]/.test(word)) return Promise.resolve(null);
    return loadShard(word[0]).then(function (d) { return d[word] || null; });
  }

  // 去掉字尾猜原形：tariffs → tariff、studies → study、planned → plan、making → make
  function candidates(word) {
    var c = [word];
    var add = function (w) { if (w.length > 1 && c.indexOf(w) === -1) c.push(w); };
    if (/ies$/.test(word)) add(word.slice(0, -3) + "y");
    if (/es$/.test(word)) add(word.slice(0, -2));
    if (/s$/.test(word)) add(word.slice(0, -1));
    if (/ied$/.test(word)) add(word.slice(0, -3) + "y");
    if (/ed$/.test(word)) { add(word.slice(0, -2)); add(word.slice(0, -1)); }
    if (/ing$/.test(word)) { add(word.slice(0, -3)); add(word.slice(0, -3) + "e"); }
    if (/(ed|ing)$/.test(word)) {
      var stem = word.replace(/(ed|ing)$/, "");
      if (/([b-df-hj-np-tv-z])\1$/.test(stem)) add(stem.slice(0, -1));
    }
    if (/ly$/.test(word)) add(word.slice(0, -2));
    if (/er$/.test(word)) add(word.slice(0, -2));
    if (/est$/.test(word)) add(word.slice(0, -3));
    return c;
  }

  // 回傳 { word, entry: [音標, 解釋, 排名, 原形?], from } 或 null
  function lookup(input) {
    var word = input.toLowerCase().replace(/’/g, "'").replace(/'s$/, "").replace(/'/g, "");
    var list = candidates(word);
    var i = 0;
    function next() {
      if (i >= list.length) return Promise.resolve(null);
      var w = list[i++];
      return rawGet(w).then(function (v) {
        if (!v) return next();
        if (typeof v === "string") {               // 變化形：went -> go
          return rawGet(v).then(function (e) {
            return e ? { word: v, entry: e, from: word } : next();
          });
        }
        return { word: w, entry: v, from: w === word ? null : word };
      });
    }
    return next();
  }

  // ---------- 朗讀 ----------
  // iPhone Safari 的注意事項：
  //  1. 第一次 speak() 必須在使用者點擊的當下同步呼叫，不能放在 setTimeout / fetch 之後
  //  2. cancel() 之後立刻 speak() 有時會被吞掉，所以只在真的正在念時才 cancel，並稍等一下再念
  //  3. utterance 物件要保留參照，否則可能被回收而不觸發 onend
  //  4. 手機靜音模式會讓網頁語音沒有聲音（單字發音改用音檔，不受影響）

  var voice = null;
  var speechToken = 0;
  var keepAlive = [];

  function pickVoice() {
    if (!("speechSynthesis" in window)) return;
    var voices = speechSynthesis.getVoices().filter(function (v) { return /^en[-_]/i.test(v.lang); });
    voice = voices.filter(function (v) { return /^en[-_]US/i.test(v.lang) && v.localService; })[0] ||
      voices.filter(function (v) { return /^en[-_]US/i.test(v.lang); })[0] ||
      voices[0] || null;
  }
  if ("speechSynthesis" in window) {
    pickVoice();
    if (speechSynthesis.addEventListener) speechSynthesis.addEventListener("voiceschanged", pickVoice);
  }

  // 長段落切成句子，避免部分瀏覽器念太長會中斷
  function splitForSpeech(text) {
    var parts = [];
    (text.match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g) || [text]).forEach(function (sentence) {
      var t = sentence.trim();
      if (!t) return;
      var last = parts[parts.length - 1];
      if (last && last.length + t.length < 220) parts[parts.length - 1] = last + " " + t;
      else parts.push(t);
    });
    return parts;
  }

  function stopSpeech() {
    speechToken++;
    stopAudio();
    var busy = "speechSynthesis" in window && (speechSynthesis.speaking || speechSynthesis.pending);
    if (busy) speechSynthesis.cancel();
    setSpeaking(null);
    return busy;
  }

  // 依序朗讀多段文字；onPart(i) 在開始念第 i 段時呼叫，全部結束或中斷時呼叫 onPart(-1)
  // restart = true 時（單字發音）每按一次都從頭念；否則正在念時再按同一個按鈕 = 停止
  function speakQueue(texts, rate, button, onPart, restart) {
    if (!("speechSynthesis" in window)) {
      alert("這個瀏覽器不支援朗讀功能");
      return;
    }
    // iPhone 有時念完不觸發 onend，所以要確認真的還在念，才當成「停止」
    var toggleOff = !restart && button !== null && speaking === button && isBusy();
    var wasBusy = stopSpeech();
    if (toggleOff) { if (onPart) onPart(-1); return; }   // 再按一次 = 停止

    var queue = [];
    texts.forEach(function (text, index) {
      splitForSpeech(text).forEach(function (chunk) { queue.push({ text: chunk, index: index }); });
    });
    var token = speechToken;
    var i = 0;
    setSpeaking(button);

    function finish() {
      if (token !== speechToken) return;
      setSpeaking(null);
      if (onPart) onPart(-1);
    }

    function next() {
      if (token !== speechToken) return;
      if (i >= queue.length) { finish(); return; }
      var item = queue[i++];
      var u = new SpeechSynthesisUtterance(item.text);
      u.lang = "en-US";
      if (voice) u.voice = voice;
      u.rate = rate || 1;
      u.onend = next;
      u.onerror = finish;
      keepAlive.push(u);
      if (keepAlive.length > 50) keepAlive.shift();
      if (onPart) onPart(item.index);
      if (speechSynthesis.paused) speechSynthesis.resume();
      speechSynthesis.speak(u);
    }

    if (wasBusy) setTimeout(next, 150);
    else next();
  }

  function speak(text, rate, button, restart) {
    speakQueue([text], rate, button, null, restart);
  }

  function setSpeaking(button) {
    if (speaking) speaking.classList.remove("is-speaking");
    speaking = button;
    if (button) button.classList.add("is-speaking");
  }

  // ---------- 單字真人發音（音檔，靜音模式也能播放） ----------

  var audioUrls = {};   // word -> 音檔網址；"" 表示查過但沒有
  var audioEl = null;

  function stopAudio() {
    if (audioEl && !audioEl.paused) audioEl.pause();
  }

  function isBusy() {
    var tts = "speechSynthesis" in window && (speechSynthesis.speaking || speechSynthesis.pending);
    var audio = audioEl && !audioEl.paused && !audioEl.ended;
    return !!(tts || audio);
  }

  // Free Dictionary API：真人發音音檔與英文例句（只送出這個英文單字）
  var dictCache = {};   // word -> Promise<{ audio, examples }>

  function fetchEntry(word) {
    if (!dictCache[word]) {
      dictCache[word] = fetch("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(word))
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (data) {
          var urls = [];
          var examples = [];
          (Array.isArray(data) ? data : []).forEach(function (entry) {
            (entry.phonetics || []).forEach(function (ph) { if (ph.audio) urls.push(ph.audio); });
            (entry.meanings || []).forEach(function (m) {
              (m.definitions || []).forEach(function (d) {
                var ex = (d.example || "").trim();
                if (ex && ex.length <= 160 && examples.indexOf(ex) === -1) examples.push(ex);
              });
            });
          });
          var url = urls.filter(function (u) { return /-us\.mp3$/.test(u); })[0] || urls[0] || "";
          audioUrls[word] = /^https:\/\//.test(url) ? url : "";
          return { audio: audioUrls[word], examples: examples.slice(0, 2) };
        })
        .catch(function () {
          delete dictCache[word];
          return { audio: "", examples: [] };
        });
    }
    return dictCache[word];
  }

  function prefetchAudio(word) {
    return fetchEntry(word).then(function (e) { return e.audio; });
  }

  // 有音檔就播音檔（必須在點擊當下同步呼叫 play），沒有就改用語音合成。每按一次都從頭念。
  function sayWord(word, button) {
    var url = audioUrls[word];
    if (url) {
      if ("speechSynthesis" in window && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
      speechToken++;
      if (!audioEl) {
        audioEl = new Audio();
        audioEl.preload = "auto";
      }
      if (audioEl.getAttribute("src") === url) {
        audioEl.pause();
        audioEl.currentTime = 0;        // 同一個字：倒回開頭，不重新下載
      } else {
        audioEl.src = url;
      }
      setSpeaking(button);
      audioEl.onended = audioEl.onerror = function () { if (speaking === button) setSpeaking(null); };
      var played = audioEl.play();
      if (played && played.catch) played.catch(function () { speak(word, 0.9, button, true); });
      return;
    }
    speak(word, 0.9, button, true);
    prefetchAudio(word);   // 下次就有音檔可用
  }

  // ---------- 生字本 ----------

  // 儲存格式：每個字 { w, …, u: 最後修改時間 }；刪除的字留下 { w, del: 1, u }，
  // 雲端同步時才知道它是「被刪除」而不是「還沒同步」（合併規則見 functions/api/vocab.js）

  function allEntries() {
    try { return JSON.parse(localStorage.getItem(VOCAB_KEY) || "[]"); } catch (e) { return []; }
  }

  function getVocab() {
    return allEntries().filter(function (v) { return !v.del; });
  }

  function saveAll(list, fromSync) {
    localStorage.setItem(VOCAB_KEY, JSON.stringify(list));
    document.dispatchEvent(new CustomEvent("vocabchange"));
    if (!fromSync) scheduleSync();
  }

  function hasWord(word) {
    return getVocab().some(function (v) { return v.w === word; });
  }

  function updateWord(word, patch) {
    var list = allEntries();
    var v = list.filter(function (x) { return x.w === word && !x.del; })[0];
    if (!v) return;
    Object.keys(patch).forEach(function (k) { v[k] = patch[k]; });
    v.u = Date.now();
    saveAll(list);
  }

  function removeWord(word) {
    var list = allEntries().filter(function (x) { return x.w !== word; });
    list.push({ w: word, del: 1, u: Date.now() });
    saveAll(list);
  }

  function toggleWord(data) {
    if (hasWord(data.w)) {
      removeWord(data.w);
      return false;
    }
    var list = allEntries().filter(function (x) { return x.w !== data.w; });   // 去掉舊的刪除紀錄
    data.u = Date.now();
    list.unshift(data);
    saveAll(list);
    fetchEntry(data.w).then(function (e) { updateWord(data.w, { ex: e.examples }); });
    return true;
  }

  // ---------- 生字本雲端同步與備份 ----------

  var SYNC_STATE_KEY = "vocabSync";
  var syncTimer = null;
  var syncing = null;
  var syncAgain = false;
  var vocabContainer = null;

  function stampOf(v) { return Number(v.u) || Date.parse(v.added || "") || 0; }

  // 合併兩份清單：同一個鍵（生字本是 w、筆記是 id）取最後修改的版本
  function mergeLists(a, b, key) {
    key = key || "w";
    var map = {};
    a.concat(b).forEach(function (v) {
      if (!v || typeof v[key] !== "string" || !v[key]) return;
      var cur = map[v[key]];
      if (!cur || stampOf(v) > stampOf(cur)) map[v[key]] = v;
    });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (x, y) {
      return (Date.parse(y.added || "") || 0) - (Date.parse(x.added || "") || 0);
    });
  }

  function syncState() {
    try { return JSON.parse(localStorage.getItem(SYNC_STATE_KEY) || "{}"); } catch (e) { return {}; }
  }

  function setSyncState(st) {
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify(st));
  }

  function scheduleSync() {
    if (!readerKey()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 3000);
  }

  function syncNow() {
    if (!readerKey()) return Promise.resolve(false);
    if (syncing) { syncAgain = true; return syncing; }
    clearTimeout(syncTimer);
    syncing = fetch("api/vocab", {
      method: "POST",
      headers: { "content-type": "application/json", "X-Reader-Key": readerKey() },
      body: JSON.stringify({ items: allEntries(), notes: allNotes() })
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok || !Array.isArray(d.items)) {
            var err = new Error(d.message || "伺服器回應 " + r.status);
            err.code = d.error || "";
            throw err;
          }
          return d;
        });
      })
      .then(function (d) {
        // 上傳期間本機可能又有變動，所以再跟本機合併一次
        saveAll(mergeLists(allEntries(), d.items), true);
        if (Array.isArray(d.notes)) saveNotes(mergeLists(allNotes(), d.notes, "id"), true);
        setSyncState({ at: Date.now() });
        return true;
      }, function (err) {
        var st = syncState();
        setSyncState({ at: st.at || 0, error: err.message || "沒有網路連線", code: err.code || "" });
        return false;
      })
      .then(function (ok) {
        syncing = null;
        if (syncAgain) { syncAgain = false; scheduleSync(); }
        if (vocabContainer && !quiz && document.body.classList.contains("view-vocab")) renderVocab(vocabContainer);
        if (notesContainer && document.body.classList.contains("view-notes")) renderNotes(notesContainer);
        return ok;
      });
    return syncing;
  }

  // 打開 App、從背景回來時同步（最多每分鐘一次）
  var lastAutoSync = 0;
  function autoSync(minGap) {
    if (!readerKey() || Date.now() - lastAutoSync < (minGap || 60000)) return;
    lastAutoSync = Date.now();
    syncNow();
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") autoSync();
  });

  function exportVocab() {
    var data = JSON.stringify({ app: "news-aggregator", version: 2, exported: new Date().toISOString(), items: allEntries(), notes: allNotes() }, null, 1);
    var name = "生字本與筆記備份-" + new Date().toISOString().slice(0, 10) + ".json";
    var file;
    try { file = new File([data], name, { type: "application/json" }); } catch (e) { file = null; }
    // iPhone 加到主畫面後無法直接下載，改用分享選單（可以存到「檔案」或傳給自己）
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function () {});
      return;
    }
    var url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    var a = h.el("a", { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  function importVocab(onDone) {
    var input = h.el("input", { type: "file", accept: "application/json,.json" });
    input.addEventListener("change", function () {
      var f = input.files && input.files[0];
      if (!f) return;
      f.text().then(function (text) {
        var data = JSON.parse(text);
        var items = Array.isArray(data) ? data : data.items;
        var notes = Array.isArray(data.notes) ? data.notes : [];
        if (!Array.isArray(items)) throw new Error("format");
        var before = getVocab().length, notesBefore = getNotes().length;
        saveAll(mergeLists(allEntries(), items));
        saveNotes(mergeLists(allNotes(), notes, "id"));
        alert("匯入完成：生字本從 " + before + " 個變成 " + getVocab().length + " 個單字，" +
          "筆記從 " + notesBefore + " 則變成 " + getNotes().length + " 則。");
        onDone();
      }).catch(function () {
        alert("無法讀取這個檔案，請選擇從生字本或筆記本匯出的備份檔（.json）。");
      });
    });
    input.click();
  }

  function syncPanel(container, rerender) {
    rerender = rerender || renderVocab;
    var st = syncState();
    var box = h.el("li", { className: "sync-box" });
    var status;
    var actions = [];

    if (!readerKey()) {
      status = "☁️ 雲端同步未啟用：輸入閱讀密碼後，手機和電腦會共用同一本生字本和筆記本。";
      var setBtn = h.el("button", { type: "button", className: "pill pill-accent", text: "輸入閱讀密碼" });
      setBtn.addEventListener("click", function () {
        box.replaceChildren(keyForm(function () { syncNow(); rerender(container); }, false));
      });
      actions.push(setBtn);
    } else {
      if (syncing) status = "☁️ 同步中…";
      else if (st.code === "unauthorized") status = "⚠️ 閱讀密碼不正確，無法同步。";
      else if (st.code === "kv_missing") status = "⚠️ 雲端儲存空間（KV）尚未設定，暫時無法同步。";
      else if (st.error) status = "⚠️ 同步失敗：" + st.error + (st.at ? "（上次成功：" + h.timeAgo(new Date(st.at).toISOString()) + "）" : "");
      else if (st.at) status = "☁️ 已同步・" + h.timeAgo(new Date(st.at).toISOString());
      else status = "☁️ 尚未同步";
      var syncBtn = h.el("button", { type: "button", className: "pill", text: "立即同步" });
      syncBtn.addEventListener("click", function () { syncNow(); rerender(container); });
      actions.push(syncBtn);
      if (st.code === "unauthorized") {
        var fixBtn = h.el("button", { type: "button", className: "pill pill-accent", text: "重新輸入密碼" });
        fixBtn.addEventListener("click", function () {
          localStorage.removeItem(READER_KEY);
          box.replaceChildren(keyForm(function () { syncNow(); rerender(container); }, true));
        });
        actions.push(fixBtn);
      }
    }

    var exportBtn = h.el("button", { type: "button", className: "pill", text: "匯出備份" });
    exportBtn.addEventListener("click", exportVocab);
    var importBtn = h.el("button", { type: "button", className: "pill", text: "匯入備份" });
    importBtn.addEventListener("click", function () { importVocab(function () { rerender(container); }); });
    actions.push(exportBtn, importBtn);

    box.appendChild(h.el("p", { className: "sync-status", text: status }));
    box.appendChild(h.el("div", { className: "sync-actions" }, actions));
    return box;
  }

  // ---------- 單字卡（底部彈出） ----------

  var sheet, sheetBody;

  function ensureSheet() {
    if (sheet) return;
    sheetBody = h.el("div", { className: "sheet-body" });
    var close = h.el("button", { type: "button", className: "sheet-close", "aria-label": "關閉", text: "✕" });
    sheet = h.el("div", { className: "sheet", role: "dialog", "aria-modal": "true", "aria-label": "單字解釋", hidden: "" }, [
      h.el("div", { className: "sheet-backdrop" }),
      h.el("div", { className: "sheet-panel" }, [close, sheetBody])
    ]);
    sheet.querySelector(".sheet-backdrop").addEventListener("click", closeSheet);
    close.addEventListener("click", closeSheet);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
    document.body.appendChild(sheet);
  }

  function closeSheet() {
    if (sheet) sheet.hidden = true;
  }

  function showWord(word, context) {
    ensureSheet();
    sheet.hidden = false;
    sheetBody.replaceChildren(h.el("p", { className: "sheet-loading", text: "查詢中…" }));

    lookup(word).then(function (res) {
      var lower = word.toLowerCase();
      var cambridge = "https://dictionary.cambridge.org/zht/%E8%A9%9E%E5%85%B8/%E8%8B%B1%E8%AA%9E-%E6%BC%A2%E8%AA%9E-%E7%B9%81%E9%AB%94/" +
        encodeURIComponent(res ? res.word : lower);
      var more = h.el("a", { className: "sheet-more", href: cambridge, target: "_blank", rel: "noopener noreferrer", text: "劍橋詞典 ↗" });

      if (!res) {
        sheetBody.replaceChildren(
          h.el("h3", { className: "sheet-word", text: word }),
          h.el("p", { className: "sheet-empty", text: "字典裡找不到這個字，可能是人名、地名或專有名詞。" }),
          h.el("div", { className: "sheet-actions" }, [more])
        );
        return;
      }

      var entry = res.entry;
      var phonetic = entry[0], meaning = entry[1], rank = entry[2], lemma = entry[3];
      prefetchAudio(res.word);
      var speakBtn = h.el("button", { type: "button", className: "pill", text: "🔊 發音" });
      speakBtn.addEventListener("click", function () { sayWord(res.word, speakBtn); });

      var saved = hasWord(res.word);
      var saveBtn = h.el("button", { type: "button", className: "pill pill-accent", text: saved ? "★ 已收藏" : "☆ 加入生字本" });
      saveBtn.addEventListener("click", function () {
        var added = toggleWord({
          w: res.word, f: word.toLowerCase(), p: phonetic, t: meaning,
          ctx: context ? context.text : "", link: context ? context.link : "",
          src: context ? context.src || "" : "",
          added: new Date().toISOString(), box: 0
        });
        saveBtn.textContent = added ? "★ 已收藏" : "☆ 加入生字本";
      });

      var head = [h.el("h3", { className: "sheet-word", text: res.word })];
      if (phonetic) head.push(h.el("span", { className: "sheet-phonetic", text: "/" + phonetic + "/" }));
      if (rank > 0) {
        var level = rank <= 3000 ? "常用" : rank <= 8000 ? "中級" : "進階";
        head.push(h.el("span", { className: "tag tag-" + (rank <= 3000 ? "easy" : rank <= 8000 ? "mid" : "hard"), text: level }));
      }

      var nodes = [h.el("div", { className: "sheet-head" }, head)];
      if (res.from) nodes.push(h.el("p", { className: "sheet-from", text: res.from + " 是 " + res.word + " 的變化形" }));
      meaning.split("\n").forEach(function (line) {
        nodes.push(h.el("p", { className: "sheet-meaning", text: line }));
      });
      if (lemma) {
        var lemmaBtn = h.el("button", { type: "button", className: "link-btn", text: "也是 " + lemma + " 的變化形，查看 " + lemma + " →" });
        lemmaBtn.addEventListener("click", function () { showWord(lemma, context); });
        nodes.push(lemmaBtn);
      }
      nodes.push(h.el("div", { className: "sheet-actions" }, [speakBtn, saveBtn, more]));
      sheetBody.replaceChildren.apply(sheetBody, nodes);
    });
  }

  // ---------- 把英文句子拆成可點的單字 ----------

  // 找出 text 第 index 個字元所在的句子（太長時只取單字前後一段）
  function sentenceAt(text, index) {
    var start = 0;
    var end = text.length;
    var re = /[.!?…]+["”’)]*(?=\s|$)/g;
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m.index < index) start = m.index + m[0].length;
      else { end = m.index + m[0].length; break; }
    }
    var sentence = text.slice(start, end).trim();
    if (sentence.length > 260) {
      var at = index - start;
      var from = Math.max(0, at - 120);
      sentence = (from > 0 ? "…" : "") + sentence.slice(from, at + 140).trim() + "…";
    }
    return sentence;
  }

  function wordify(text, query, onWord) {
    var frag = document.createDocumentFragment();
    var q = (query || "").toLowerCase();
    var pos = 0;
    var m;
    WORD_RE.lastIndex = 0;
    while ((m = WORD_RE.exec(text)) !== null) {
      if (m.index > pos) frag.appendChild(document.createTextNode(text.slice(pos, m.index)));
      var w = m[0];
      var span = h.el("span", { className: "w", "data-w": w, "data-i": String(m.index), text: w });
      if (q && w.toLowerCase().indexOf(q) !== -1) span.classList.add("match");
      span.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        var t = e.currentTarget;
        onWord(t.getAttribute("data-w"), sentenceAt(text, parseInt(t.getAttribute("data-i"), 10)));
      });
      frag.appendChild(span);
      pos = m.index + w.length;
    }
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    return frag;
  }

  // 標示難字：不在常用字清單、而且是小寫開頭（大寫多半是人名地名）
  function markHard(root) {
    loadEasy().then(function (easy) {
      if (!easy.size) return;
      root.querySelectorAll(".w").forEach(function (s) {
        var w = s.getAttribute("data-w");
        if (!/^[a-z]/.test(w) || w.length < 4) return;
        var base = w.toLowerCase().replace(/’/g, "'").replace(/'s$/, "");
        if (easy.has(base) || base.split("-").every(function (p) { return easy.has(p); })) return;
        var c = candidates(base);
        if (c.some(function (x) { return easy.has(x); })) return;
        s.classList.add("hard");
      });
    });
  }

  // ---------- 閱讀全文 ----------

  var articles = {};   // url -> Promise<{ title, paragraphs }>
  var reader = null;

  function canRead(url) {
    try {
      var host = new URL(url).hostname;
      return READER_HOSTS.some(function (d) { return host === d || host.slice(-(d.length + 1)) === "." + d; });
    } catch (e) { return false; }
  }

  // 閱讀全文只限網站擁有者：密碼存在這支手機的瀏覽器裡
  function readerKey() {
    return localStorage.getItem(READER_KEY) || "";
  }

  function loadArticle(url) {
    if (!articles[url]) {
      articles[url] = fetch(ARTICLE_API + encodeURIComponent(url), { headers: { "X-Reader-Key": readerKey() } })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (data) {
            if (!r.ok || !data.paragraphs) {
              delete articles[url];
              var err = new Error(data.message || "讀取失敗（" + r.status + "）");
              err.code = data.error || "";
              throw err;
            }
            return data;
          });
        }, function () {
          delete articles[url];
          throw new Error("沒有網路連線");
        });
    }
    return articles[url];
  }

  // ---------- 公式（MathJax） ----------

  var mathjax = null;

  function loadMathJax() {
    if (!mathjax) {
      mathjax = new Promise(function (resolve, reject) {
        window.MathJax = {
          tex: { inlineMath: { "[+]": [["$", "$"]] }, tags: "ams" },
          startup: { typeset: false }
        };
        var script = document.createElement("script");
        script.src = MATHJAX_SRC;
        script.async = true;
        script.onload = function () { window.MathJax.startup.promise.then(resolve, reject); };
        script.onerror = function () { mathjax = null; reject(new Error("公式元件載入失敗")); };
        document.head.appendChild(script);
      });
    }
    return mathjax;
  }

  // 太寬的公式縮小到剛好放得下，但最多縮到 60%，再小就看不清楚；
  // 還是放不下的公式在自己的框裡左右滑動（見 style.css 的 .has-math）
  var MIN_FORMULA_SCALE = 0.6;

  // MathJax 會在公式上自己設定 font-size（配合周圍文字），所以縮放設在外面包的一層上
  function fitFormulas(root) {
    root.querySelectorAll('mjx-container[display="true"]').forEach(function (box) {
      var wrap = box.parentNode;
      if (!wrap.classList || !wrap.classList.contains("formula-fit")) {
        wrap = h.el("div", { className: "formula-fit" });
        box.parentNode.insertBefore(wrap, box);
        wrap.appendChild(box);
      }
      wrap.style.fontSize = "";
      var need = box.scrollWidth;
      var room = wrap.clientWidth;
      if (need > room + 1) {
        var scale = Math.max(MIN_FORMULA_SCALE, Math.floor((room / need) * 100) / 100);
        wrap.style.fontSize = Math.round(scale * 100) + "%";
      }
    });
  }

  // MathJax 4 在 typesetPromise 完成後才把公式放進畫面（字型是非同步載入的），
  // 所以改成監看：有公式加進來時再調整寬度
  function watchFormulas(root) {
    var timer = null;
    var schedule = function () {
      clearTimeout(timer);
      timer = setTimeout(function () { fitFormulas(root); }, 100);
    };
    new MutationObserver(function (records) {
      var added = records.some(function (r) {
        return Array.prototype.some.call(r.addedNodes, function (n) { return n.nodeName === "MJX-CONTAINER"; });
      });
      if (added) schedule();
    }).observe(root, { childList: true, subtree: true });
    schedule();
  }

  // 中文文章的段落：文字之外，數學傳播還有小標題、圖片、圖說、參考文獻
  function zhBlock(block) {
    if (typeof block === "string") return h.el("p", { className: "reader-p", text: block });
    if (block.h) return h.el("h2", { className: "reader-h", text: block.h });
    if (block.caption) return h.el("p", { className: "reader-caption", text: block.caption });
    if (block.ref) return h.el("p", { className: "reader-ref", text: block.ref });
    if (block.img && h.isHttp(block.img)) {
      return h.el("figure", { className: "reader-fig" }, [
        h.el("img", { src: block.img, alt: "", loading: "lazy", decoding: "async" })
      ]);
    }
    return null;
  }

  function closeReader(fromHistory) {
    if (!reader || reader.hidden) return;
    stopSpeech();
    closeSheet();
    hideHighlightBar(true);
    readerCtx = null;
    reader.hidden = true;
    document.body.classList.remove("reader-open");
    if (!fromHistory && history.state && history.state.reader) history.back();
  }

  window.addEventListener("popstate", function () { closeReader(true); });

  function keyForm(onSaved, wrong) {
    var input = h.el("input", { type: "password", className: "key-input", placeholder: "閱讀密碼", autocomplete: "current-password", "aria-label": "閱讀密碼" });
    var save = h.el("button", { type: "submit", className: "pill pill-accent", text: "確定" });
    var form = h.el("form", { className: "key-form" }, [input, save]);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v) return;
      localStorage.setItem(READER_KEY, v);
      document.dispatchEvent(new Event("readerkeychange"));
      onSaved();
    });
    return h.el("div", { className: "key-box" }, [
      h.el("p", { text: wrong
        ? "密碼不正確，請再試一次。"
        : "閱讀全文只限網站擁有者使用。如果你是擁有者，請輸入閱讀密碼（只需要輸入一次）。" }),
      form
    ]);
  }

  function openReader(item, link, lang, focusNote) {
    var english = lang !== "zh";
    if (!reader) {
      reader = h.el("div", { className: "reader", role: "dialog", "aria-modal": "true", "aria-label": "閱讀全文", hidden: "" });
      document.body.appendChild(reader);
    }
    stopSpeech();
    reader.hidden = false;
    reader.scrollTop = 0;
    document.body.classList.add("reader-open");
    if (!(history.state && history.state.reader)) history.pushState({ reader: true }, "");

    var onWord = function (w, sentence) {
      showWord(w, { text: sentence || item.title, link: link, src: item.source });
    };

    var closeBtn = h.el("button", { type: "button", className: "reader-close", "aria-label": "關閉", text: "✕" });
    closeBtn.addEventListener("click", function () { closeReader(false); });

    var readAll = h.el("button", { type: "button", className: "pill pill-accent", text: "🔊 全文朗讀" });
    var slow = h.el("button", { type: "button", className: "pill", "aria-pressed": "false", text: "🐢 慢速" });
    slow.addEventListener("click", function () {
      var on = slow.getAttribute("aria-pressed") !== "true";
      slow.setAttribute("aria-pressed", String(on));
      slow.classList.toggle("is-speaking", on);
    });
    var rate = function () { return slow.getAttribute("aria-pressed") === "true" ? 0.7 : 1; };

    var original = h.el("a", { className: "pill", href: link, target: "_blank", rel: "noopener noreferrer", text: "原文 ↗" });
    var translate = h.el("a", {
      className: "pill", target: "_blank", rel: "noopener noreferrer", text: "翻譯 ↗",
      href: "https://translate.google.com/translate?sl=en&tl=zh-TW&u=" + encodeURIComponent(link)
    });

    var bar = h.el("div", { className: "reader-bar" }, [
      closeBtn,
      h.el("div", { className: "reader-tools" }, english ? [readAll, slow, original, translate] : [original])
    ]);

    var title = h.el("h1", { className: "reader-title" + (english ? " en-text" : "") });
    if (english) title.appendChild(wordify(item.title, "", onWord));
    else title.textContent = item.title;
    var body = h.el("div", { className: "reader-body" }, [
      h.el("p", { className: "sheet-loading", text: "正在載入全文…" })
    ]);
    var hint = h.el("p", { className: "reader-hint", text: english
      ? "點任何單字查中文；虛線底線是較難的字。選取一段文字可以畫重點，會收進筆記本。朗讀沒有聲音時，請確認手機沒有開啟靜音模式。"
      : "選取一段文字可以畫重點，會收進「📒 筆記本」；點螢光的地方可以加註記。" });

    var article = h.el("article", { className: "reader-article container" + (english ? "" : " reader-zh") }, [
      h.el("div", { className: "card-meta" }, [
        h.el("span", { className: "badge", text: item.source }),
        english ? h.el("span", { className: "badge badge-en", text: "EN" }) : null,
        item.issue ? h.el("span", { text: item.issue }) : null
      ]),
      title,
      hint,
      body
    ]);
    reader.replaceChildren(bar, article, highlightBar());
    readerCtx = { item: item, link: link, lang: english ? "en" : "zh", body: body };
    if (english) markHard(title);
    load();

    function load() {
    body.replaceChildren(h.el("p", { className: "sheet-loading", text: "正在載入全文…" }));
    loadArticle(link).then(function (data) {
      if (reader.hidden) return;
      var paras = [];
      if (!english) {
        var zh = data.paragraphs.map(function (block, i) {
          var node = zhBlock(block);
          if (node && node.tagName !== "FIGURE") node.setAttribute("data-para", String(i));   // 畫重點用的段落編號
          return node;
        }).filter(Boolean);
        zh.push(sourceNote());
        body.replaceChildren.apply(body, zh);
        if (data.math) {
          body.classList.add("has-math");
          watchFormulas(body);
          // 公式排版會改變文字內容，排好之後才畫上重點，位置才會跟畫的時候一致
          loadMathJax().then(function () {
            return window.MathJax.typesetPromise([body]);
          }).catch(function () {
            body.insertBefore(h.el("p", { className: "sheet-empty", text: "公式無法顯示，請改到原網站閱讀。" }), body.firstChild);
          }).then(function () { applyNotes(body, link, focusNote); });
        } else {
          applyNotes(body, link, focusNote);
        }
        return;
      }
      var nodes = data.paragraphs.map(function (text, index) {
        var play = h.el("button", { type: "button", className: "para-play", "aria-label": "朗讀這一段", text: "▶" });
        var p = h.el("p", { className: "reader-p en-text", "data-para": String(index) }, [play]);
        p.appendChild(wordify(text, "", onWord));
        play.addEventListener("click", function () {
          speakQueue([text], rate(), play, function (i) { highlight(i === -1 ? -1 : index); });
        });
        paras.push(p);
        return p;
      });
      nodes.push(sourceNote());
      body.replaceChildren.apply(body, nodes);
      markHard(body);
      applyNotes(body, link, focusNote);

      function highlight(index) {
        paras.forEach(function (p, i) { p.classList.toggle("is-reading", i === index); });
        if (index >= 0) paras[index].scrollIntoView({ block: "center", behavior: "smooth" });
      }
      readAll.onclick = function () {
        speakQueue(data.paragraphs, rate(), readAll, highlight);
      };
    }).catch(function (err) {
      if (reader.hidden) return;
      if (err.code === "unauthorized") {
        var wrong = !!readerKey();
        if (wrong) localStorage.removeItem(READER_KEY);
        body.replaceChildren(
          keyForm(load, wrong),
          h.el("a", { className: "pill", href: link, target: "_blank", rel: "noopener noreferrer", text: "改到原網站閱讀 ↗" })
        );
        return;
      }
      body.replaceChildren(
        h.el("p", { className: "sheet-empty", text: "無法在 App 內顯示全文：" + err.message }),
        h.el("a", { className: "pill pill-accent", href: link, target: "_blank", rel: "noopener noreferrer", text: "改到原網站閱讀 ↗" })
      );
      readAll.onclick = function () { speak(item.title, rate(), readAll); };
    });
    }

    function sourceNote() {
      return h.el("p", { className: "reader-source" }, [
        document.createTextNode("內容來源："),
        h.el("a", { href: link, target: "_blank", rel: "noopener noreferrer", text: item.source + " 原文" }),
        document.createTextNode("。版權屬於原始媒體，僅供個人閱讀。")
      ]);
    }

    readAll.onclick = function () { speak(item.title, rate(), readAll); };
  }

  // ---------- 英文新聞卡片 ----------

  function preferredLevel() {
    return parseInt(localStorage.getItem(LEVEL_KEY) || "2", 10);
  }

  // 已輸入閱讀密碼時，標出不能在 App 內閱讀、點了會開原網站的文章（沒有密碼時全部都開原網站，不用標）
  function externalTag(link) {
    if (!readerKey() || canRead(link)) return null;
    return h.el("span", { className: "badge badge-ext", text: "↗ 原網站", title: "這個網站不支援 App 內閱讀，會開啟原網站" });
  }

  function renderCard(item, query) {
    var levels = item.levels && item.levels.length ? item.levels : null;
    var current = levels
      ? (levels.filter(function (l) { return l.level === preferredLevel(); })[0] || levels[0])
      : { link: item.link, summary: item.summary };

    var onWord = function (w, sentence) {
      showWord(w, { text: sentence || item.title, link: current.link, src: item.source });
    };

    var title = h.el("h2", { className: "card-title en-text" });
    title.appendChild(wordify(item.title, query, onWord));

    var summary = h.el("p", { className: "card-summary en-text is-open" });
    var fillSummary = function () {
      summary.replaceChildren(wordify(current.summary || "", query, onWord));
      markHard(summary);
    };
    fillSummary();

    var original = h.el("a", { className: "pill", target: "_blank", rel: "noopener noreferrer", text: "原文 ↗" });
    var translate = h.el("a", { className: "pill", target: "_blank", rel: "noopener noreferrer", text: "翻譯 ↗", title: "用 Google 翻譯成中文" });
    var setLinks = function () {
      original.href = current.link;
      translate.href = "https://translate.google.com/translate?sl=en&tl=zh-TW&u=" + encodeURIComponent(current.link);
    };
    setLinks();

    var readBtn = h.el("button", { type: "button", className: "pill", text: "🔊 朗讀" });
    var readText = function () { return item.title + ". " + (current.summary || "").replace(/…$/, ""); };
    readBtn.addEventListener("click", function () { speak(readText(), 1, readBtn); });

    var fullBtn = h.el("button", { type: "button", className: "pill pill-accent", text: "📖 閱讀全文" });
    fullBtn.addEventListener("click", function () { openReader(item, current.link, "en"); });
    var setFull = function () { fullBtn.hidden = !canRead(current.link); };
    setFull();

    var tools = [fullBtn, readBtn, original, translate];

    var levelBar = null;
    if (levels && levels.length > 1) {
      levelBar = h.el("div", { className: "levels", role: "group", "aria-label": "英文難度" },
        [h.el("span", { className: "levels-label", text: "難度" })]);
      levels.forEach(function (l) {
        var b = h.el("button", {
          type: "button", className: "level-btn",
          "aria-pressed": String(l === current), text: String(l.level)
        });
        b.addEventListener("click", function () {
          current = l;
          localStorage.setItem(LEVEL_KEY, String(l.level));
          levelBar.querySelectorAll(".level-btn").forEach(function (x) {
            x.setAttribute("aria-pressed", String(x === b));
          });
          fillSummary();
          setLinks();
          setFull();
        });
        levelBar.appendChild(b);
      });
    }

    var thumb = null;
    if (h.isHttp(item.image)) {
      thumb = h.el("img", { className: "thumb", src: item.image, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
      thumb.addEventListener("error", function () { thumb.remove(); });
    }

    var card = h.el("li", { className: "card card-en" }, [
      h.el("div", { className: "card-body" }, [
        h.el("div", { className: "card-meta" }, [
          h.el("span", { className: "badge", text: item.source }),
          h.el("span", { className: "badge badge-en", text: "EN" }),
          externalTag(item.link),
          h.el("span", { text: "·" }),
          h.el("time", { datetime: item.published, title: h.fullTime(item.published), text: h.timeAgo(item.published) })
        ]),
        title,
        summary,
        levelBar,
        h.el("div", { className: "card-tools" }, tools)
      ]),
      thumb
    ]);
    markHard(title);
    return card;
  }

  // ---------- 生字本頁面 ----------
  // 間隔複習（Leitner）：box 0~5，答對升一級、答錯回到 0；下次複習 = 現在 + INTERVALS[box] 天

  var INTERVALS = [0, 1, 3, 7, 14, 30];
  var DAY = 24 * 60 * 60 * 1000;
  var quiz = null;          // 測驗進行中時的狀態
  var exFetching = false;

  function isDue(v) { return !v.due || new Date(v.due).getTime() <= Date.now(); }

  function dueWords() { return getVocab().filter(isDue); }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  // 比對單字在句子裡的各種形式：收藏時點的字形、原形，以及原形加字尾（tariff → tariffs）
  function wordPattern(v) {
    var forms = [v.w];
    if (v.f && v.f !== v.w) forms.unshift(v.f);
    return new RegExp("\\b(" + forms.map(escapeRe).join("|") + ")[a-z]*\\b", "gi");
  }

  function markWord(text, v) {
    var frag = document.createDocumentFragment();
    var re = wordPattern(v);
    var pos = 0;
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > pos) frag.appendChild(document.createTextNode(text.slice(pos, m.index)));
      frag.appendChild(h.el("mark", { text: m[0] }));
      pos = m.index + m[0].length;
    }
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    return frag;
  }

  // 挖空例句：把單字換成「t______」
  function clozeOf(v) {
    var sentences = [v.ctx].concat(v.ex || []).filter(Boolean);
    for (var i = 0; i < sentences.length; i++) {
      var re = wordPattern(v);
      if (re.test(sentences[i])) {
        return sentences[i].replace(wordPattern(v), function (w) {
          return w[0] + new Array(w.length).join("_");
        });
      }
    }
    return "";
  }

  function examplesBlock(v) {
    var box = h.el("div", { className: "vocab-examples" });
    if (v.ctx) {
      var a = h.isHttp(v.link)
        ? h.el("a", { href: v.link, target: "_blank", rel: "noopener noreferrer" })
        : h.el("span");
      a.appendChild(markWord(v.ctx, v));
      box.appendChild(h.el("p", { className: "vocab-ctx" }, [
        h.el("span", { className: "ex-label", text: "新聞" + (v.src ? "・" + v.src : "") }), a
      ]));
    }
    (v.ex || []).forEach(function (ex) {
      var p = h.el("p", { className: "vocab-ctx" }, [h.el("span", { className: "ex-label", text: "例句" })]);
      p.appendChild(markWord(ex, v));
      box.appendChild(p);
    });
    return box;
  }

  function levelDots(v) {
    var box = v.box || 0;
    var dots = "";
    for (var i = 1; i <= 5; i++) dots += i <= box ? "●" : "○";
    var next;
    if (isDue(v)) next = "今天複習";
    else {
      var days = Math.ceil((new Date(v.due).getTime() - Date.now()) / DAY);
      next = days + " 天後複習";
    }
    return h.el("p", { className: "vocab-level" }, [
      h.el("span", { className: "dots", title: "熟練度 " + box + " / 5", text: dots }),
      document.createTextNode(" " + next)
    ]);
  }

  // 舊的收藏沒有字典例句：背景補抓一次（最多 30 個），抓完重新整理頁面
  function fillMissingExamples(container) {
    if (exFetching) return;
    var missing = getVocab().filter(function (v) { return !v.ex; }).slice(0, 30);
    if (!missing.length) return;
    exFetching = true;
    Promise.all(missing.map(function (v) {
      return fetchEntry(v.w).then(function (e) { updateWord(v.w, { ex: e.examples }); });
    })).then(function () {
      exFetching = false;
      if (!quiz && document.body.classList.contains("view-vocab")) renderVocab(container);
    });
  }

  function renderVocab(container) {
    vocabContainer = container;
    if (quiz) { renderQuiz(container); return; }
    autoSync(10000);
    var list = getVocab();
    var due = dueWords();
    var nodes = [];

    var intro = h.el("li", { className: "vocab-intro" }, [
      h.el("p", { text: list.length
        ? "共 " + list.length + " 個單字，今天要複習 " + due.length + " 個。"
        : "還沒有收藏的單字。到「英文」分頁點任何一個單字，就能查中文並加入生字本。" })
    ]);
    nodes.push(intro);
    nodes.push(syncPanel(container));

    if (list.length) {
      var pool = due.length ? due : list;
      var label = due.length ? "（" + due.length + " 個）" : "（提前複習全部）";
      var modes = [
        ["en", "🃏 英 → 中", "看英文，想中文意思"],
        ["zh", "🃏 中 → 英", "看中文和挖空例句，想英文"],
        ["hang", "🎯 猜字遊戲", "一次猜一個字母，錯 6 次就輸"]
      ];
      var quizBox = h.el("li", { className: "quiz-start" }, [
        h.el("p", { className: "quiz-start-title", text: "開始測驗" + label })
      ]);
      var row = h.el("div", { className: "quiz-modes" });
      modes.forEach(function (m) {
        var b = h.el("button", { type: "button", className: "quiz-mode" }, [
          h.el("b", { text: m[1] }), h.el("span", { text: m[2] })
        ]);
        b.addEventListener("click", function () { startQuiz(container, pool, m[0]); });
        row.appendChild(b);
      });
      quizBox.appendChild(row);
      nodes.push(quizBox);
    }

    list.slice(0, 30).forEach(function (v) { prefetchAudio(v.w); });
    fillMissingExamples(container);

    list.forEach(function (v) {
      var speakBtn = h.el("button", { type: "button", className: "pill", text: "🔊", "aria-label": "發音" });
      speakBtn.addEventListener("click", function () { sayWord(v.w, speakBtn); });
      var removeBtn = h.el("button", { type: "button", className: "pill", text: "移除" });
      removeBtn.addEventListener("click", function () {
        if (!confirm("從生字本移除「" + v.w + "」？")) return;
        removeWord(v.w);
        renderVocab(container);
      });

      var meaning = h.el("div", { className: "vocab-meaning" });
      (v.t || "").split("\n").forEach(function (line) { meaning.appendChild(h.el("p", { text: line })); });

      nodes.push(h.el("li", { className: "card vocab-card" }, [
        h.el("div", { className: "card-body" }, [
          h.el("div", { className: "vocab-head" }, [
            h.el("h2", { className: "vocab-word", text: v.w }),
            v.p ? h.el("span", { className: "sheet-phonetic", text: "/" + v.p + "/" }) : null,
            h.el("span", { className: "vocab-actions" }, [speakBtn, removeBtn])
          ]),
          meaning,
          examplesBlock(v),
          levelDots(v)
        ])
      ]));
    });

    container.replaceChildren.apply(container, nodes);
  }

  // ---------- 測驗 ----------

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function startQuiz(container, words, mode) {
    var queue = shuffle(words.slice()).slice(0, 20).map(function (v) { return v.w; });
    quiz = { mode: mode, queue: queue, pos: 0, total: queue.length, ok: 0, miss: 0, retried: {}, flipped: false, guessed: [] };
    window.scrollTo(0, 0);
    renderQuiz(container);
  }

  function endQuiz(container) {
    stopSpeech();
    quiz = null;
    renderVocab(container);
  }

  function answer(container, v, remembered) {
    var box = remembered ? Math.min((v.box || 0) + 1, 5) : 0;
    var due = new Date(Date.now() + INTERVALS[box] * DAY);
    if (remembered) due.setHours(4, 0, 0, 0);   // 以「天」為單位：到期那天凌晨就算該複習
    updateWord(v.w, { box: box, due: due.toISOString() });
    if (remembered) quiz.ok++;
    else {
      quiz.miss++;
      if (!quiz.retried[v.w]) { quiz.retried[v.w] = true; quiz.queue.push(v.w); }   // 答錯的同一輪再考一次
    }
    quiz.pos++;
    quiz.flipped = false;
    quiz.guessed = [];
    renderQuiz(container);
  }

  function renderQuiz(container) {
    var vocab = getVocab();
    // 跳過測驗中途被移除的字
    while (quiz.pos < quiz.queue.length && !vocab.some(function (x) { return x.w === quiz.queue[quiz.pos]; })) quiz.pos++;

    var quitBtn = h.el("button", { type: "button", className: "pill", text: "結束" });
    quitBtn.addEventListener("click", function () { endQuiz(container); });

    if (quiz.pos >= quiz.queue.length) {
      var again = h.el("button", { type: "button", className: "pill pill-accent", text: "再測一次" });
      again.addEventListener("click", function () {
        var pool = dueWords();
        startQuiz(container, pool.length ? pool : getVocab(), quiz.mode);
      });
      var back = h.el("button", { type: "button", className: "pill", text: "回到生字本" });
      back.addEventListener("click", function () { endQuiz(container); });
      container.replaceChildren(h.el("li", { className: "quiz-card quiz-done" }, [
        h.el("p", { className: "quiz-big", text: "🎉 完成！" }),
        h.el("p", { text: "記得 " + quiz.ok + " 次、不記得 " + quiz.miss + " 次。答錯的字會排在明天優先複習。" }),
        h.el("div", { className: "quiz-actions" }, [again, back])
      ]));
      return;
    }

    var v = vocab.filter(function (x) { return x.w === quiz.queue[quiz.pos]; })[0];
    var progress = h.el("div", { className: "quiz-top" }, [
      h.el("span", { text: "第 " + (quiz.pos + 1) + " / " + quiz.queue.length + " 題" }),
      h.el("div", { className: "quiz-bar" }, [
        h.el("div", { className: "quiz-bar-fill", style: "width:" + Math.round(quiz.pos / quiz.queue.length * 100) + "%" })
      ]),
      quitBtn
    ]);

    var body = quiz.mode === "hang" ? hangmanCard(container, v) : flashCard(container, v);
    container.replaceChildren(h.el("li", { className: "quiz-wrap" }, [progress, body]));
  }

  function speakButton(v) {
    var b = h.el("button", { type: "button", className: "pill", text: "🔊 發音" });
    b.addEventListener("click", function (e) { e.stopPropagation(); sayWord(v.w, b); });
    return b;
  }

  function answerSide(v) {
    var meaning = h.el("div", { className: "vocab-meaning" });
    (v.t || "").split("\n").forEach(function (line) { meaning.appendChild(h.el("p", { text: line })); });
    return [
      h.el("div", { className: "quiz-word-row" }, [
        h.el("p", { className: "quiz-word", text: v.w }),
        v.p ? h.el("span", { className: "sheet-phonetic", text: "/" + v.p + "/" }) : null,
        speakButton(v)
      ]),
      meaning,
      examplesBlock(v)
    ];
  }

  function flashCard(container, v) {
    var front;
    if (quiz.mode === "en") {
      front = [
        h.el("p", { className: "quiz-word", text: v.w }),
        v.p ? h.el("p", { className: "sheet-phonetic", text: "/" + v.p + "/" }) : null,
        speakButton(v),
        h.el("p", { className: "quiz-hint", text: "想想看中文意思，再點卡片翻面" })
      ];
    } else {
      var meaning = h.el("div", { className: "vocab-meaning quiz-meaning" });
      (v.t || "").split("\n").forEach(function (line) { meaning.appendChild(h.el("p", { text: line })); });
      var cloze = clozeOf(v);
      front = [
        meaning,
        cloze ? h.el("p", { className: "quiz-cloze en-text", text: cloze }) : null,
        h.el("p", { className: "quiz-hint", text: "提示：" + v.w[0] + " 開頭，共 " + v.w.length + " 個字母。想出英文後點卡片翻面" })
      ];
    }

    var card = h.el("div", { className: "quiz-card" + (quiz.flipped ? " is-flipped" : ""), role: "button", tabindex: "0" },
      quiz.flipped ? answerSide(v) : front);
    var flip = function () {
      if (quiz.flipped) return;
      quiz.flipped = true;
      if (quiz.mode === "zh") sayWord(v.w, null);   // 中 → 英：翻面時順便念出來
      renderQuiz(container);
    };
    card.addEventListener("click", flip);
    card.addEventListener("keydown", function (e) { if (e.key === " " || e.key === "Enter") { e.preventDefault(); flip(); } });

    var nodes = [card];
    if (quiz.flipped) {
      var no = h.el("button", { type: "button", className: "quiz-answer no", text: "😣 不記得" });
      var yes = h.el("button", { type: "button", className: "quiz-answer yes", text: "🙂 記得" });
      no.addEventListener("click", function () { answer(container, v, false); });
      yes.addEventListener("click", function () { answer(container, v, true); });
      nodes.push(h.el("div", { className: "quiz-actions" }, [no, yes]));
    } else {
      var show = h.el("button", { type: "button", className: "quiz-answer flip", text: "翻面看答案" });
      show.addEventListener("click", flip);
      nodes.push(h.el("div", { className: "quiz-actions" }, [show]));
    }
    return h.el("div", { className: "quiz-body" }, nodes);
  }

  // ---------- 猜字遊戲（Hangman） ----------

  var MAX_WRONG = 6;

  function hangmanSvg(wrong) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 120 120");
    svg.setAttribute("class", "hang-svg");
    svg.setAttribute("aria-label", "已猜錯 " + wrong + " 次，最多 " + MAX_WRONG + " 次");
    var parts = [
      // 支架（一開始就有）
      ["line", { x1: 10, y1: 112, x2: 70, y2: 112, cls: "frame" }],
      ["line", { x1: 30, y1: 112, x2: 30, y2: 10, cls: "frame" }],
      ["line", { x1: 30, y1: 10, x2: 80, y2: 10, cls: "frame" }],
      ["line", { x1: 80, y1: 10, x2: 80, y2: 24, cls: "frame" }],
      // 人形：猜錯一次加一筆
      ["circle", { cx: 80, cy: 34, r: 10, step: 1 }],
      ["line", { x1: 80, y1: 44, x2: 80, y2: 74, step: 2 }],
      ["line", { x1: 80, y1: 52, x2: 66, y2: 64, step: 3 }],
      ["line", { x1: 80, y1: 52, x2: 94, y2: 64, step: 4 }],
      ["line", { x1: 80, y1: 74, x2: 68, y2: 94, step: 5 }],
      ["line", { x1: 80, y1: 74, x2: 92, y2: 94, step: 6 }]
    ];
    parts.forEach(function (p) {
      var a = p[1];
      if (a.step && a.step > wrong) return;
      var el = document.createElementNS(ns, p[0]);
      Object.keys(a).forEach(function (k) { if (k !== "cls" && k !== "step") el.setAttribute(k, a[k]); });
      el.setAttribute("class", a.cls || "body");
      svg.appendChild(el);
    });
    return svg;
  }

  function hangmanCard(container, v) {
    var word = v.w.toLowerCase();
    var letters = word.replace(/[^a-z]/g, "").split("");
    var guessed = quiz.guessed;
    var wrong = guessed.filter(function (c) { return letters.indexOf(c) === -1; }).length;
    var solved = letters.every(function (c) { return guessed.indexOf(c) !== -1; });
    var lost = wrong >= MAX_WRONG;
    var over = solved || lost;

    var slots = h.el("p", { className: "hang-word en-text" });
    word.split("").forEach(function (c) {
      var shown = !/[a-z]/.test(c) || guessed.indexOf(c) !== -1 || over;
      slots.appendChild(h.el("span", {
        className: "hang-slot" + (over && guessed.indexOf(c) === -1 && /[a-z]/.test(c) ? " missed" : ""),
        text: shown ? c : ""
      }));
    });

    var meaning = h.el("div", { className: "vocab-meaning quiz-meaning" });
    (v.t || "").split("\n").forEach(function (line) { meaning.appendChild(h.el("p", { text: line })); });
    var cloze = clozeOf(v);

    var nodes = [
      h.el("div", { className: "hang-top" }, [
        hangmanSvg(wrong),
        h.el("div", { className: "hang-info" }, [
          meaning,
          h.el("p", { className: "quiz-hint", text: "剩下 " + (MAX_WRONG - wrong) + " 次機會" })
        ])
      ]),
      cloze ? h.el("p", { className: "quiz-cloze en-text", text: cloze }) : null,
      slots
    ];

    if (!over) {
      var kb = h.el("div", { className: "hang-keys" });
      ["qwertyuiop", "asdfghjkl", "zxcvbnm"].forEach(function (rowKeys) {
      var row = h.el("div", { className: "hang-row" });
      kb.appendChild(row);
      rowKeys.split("").forEach(function (c) {
        var used = guessed.indexOf(c) !== -1;
        var key = h.el("button", {
          type: "button",
          className: "hang-key" + (used ? (letters.indexOf(c) !== -1 ? " hit" : " miss") : ""),
          text: c
        });
        if (used) key.disabled = true;
        key.addEventListener("click", function () {
          quiz.guessed.push(c);
          var nowSolved = letters.every(function (x) { return quiz.guessed.indexOf(x) !== -1; });
          if (nowSolved) sayWord(v.w, null);   // 猜中時念出來（在點擊當下呼叫，iPhone 才會出聲）
          renderQuiz(container);
        });
        row.appendChild(key);
      });
      });
      nodes.push(kb);
    } else {
      nodes.push(h.el("p", { className: "quiz-big", text: solved ? "🎉 答對了！" : "😵 沒猜到，答案是 " + v.w }));
      nodes.push(h.el("div", { className: "quiz-card is-flipped" }, answerSide(v)));
      var next = h.el("button", { type: "button", className: "quiz-answer yes", text: "下一題 →" });
      next.addEventListener("click", function () { answer(container, v, solved); });
      nodes.push(h.el("div", { className: "quiz-actions" }, [next]));
    }
    return h.el("div", { className: "quiz-body" }, nodes);
  }

  // ---------- 閱讀筆記：畫重點、收藏金句 ----------
  // 每則筆記 { id, link, title, src, lang, segs: [{ p: 段落編號, s, e: 段落文字中的起訖位置, t: 那段文字 }],
  //           text: 畫起來的全文, note: 自己的註記, added, u }；刪除留下 { id, del: 1, u }，跟生字本一起同步

  var NOTES_KEY = "notes";
  var notesContainer = null;
  var readerCtx = null;       // 目前打開的全文 { item, link, lang, body }
  var hlBar = null;
  var hlRange = null;         // 最後一次選取的範圍（點按鈕時選取可能已經被取消）
  var hlHideTimer = null;

  function allNotes() {
    try { return JSON.parse(localStorage.getItem(NOTES_KEY) || "[]"); } catch (e) { return []; }
  }

  function getNotes() {
    return allNotes().filter(function (n) { return !n.del; });
  }

  function saveNotes(list, fromSync) {
    localStorage.setItem(NOTES_KEY, JSON.stringify(list));
    document.dispatchEvent(new CustomEvent("noteschange"));
    if (!fromSync) scheduleSync();
  }

  function findNote(id) {
    return getNotes().filter(function (n) { return n.id === id; })[0] || null;
  }

  function addNote(n) {
    n.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    n.added = new Date().toISOString();
    n.u = Date.now();
    var list = allNotes();
    list.unshift(n);
    saveNotes(list);
    return n;
  }

  function updateNote(id, patch) {
    var list = allNotes();
    var n = list.filter(function (x) { return x.id === id && !x.del; })[0];
    if (!n) return;
    Object.keys(patch).forEach(function (k) { n[k] = patch[k]; });
    n.u = Date.now();
    saveNotes(list);
  }

  function removeNote(id) {
    var list = allNotes().filter(function (x) { return x.id !== id; });
    list.push({ id: id, del: 1, u: Date.now() });
    saveNotes(list);
  }

  // 段落裡的文字節點（不含朗讀按鈕、公式）
  function textNodesIn(el) {
    var out = [];
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        return n.parentNode && n.parentNode.closest && n.parentNode.closest("button, mjx-container")
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) out.push(walker.currentNode);
    return out;
  }

  function blockText(el) {
    return textNodesIn(el).map(function (n) { return n.data; }).join("");
  }

  // 把選取範圍換成「第幾段的第幾個字到第幾個字」，跨段落時每段各一筆
  function rangeToSegs(range, body) {
    var segs = [];
    body.querySelectorAll("[data-para]").forEach(function (el) {
      if (!range.intersectsNode(el)) return;
      var pos = 0, s = -1, e = -1;
      textNodesIn(el).forEach(function (n) {
        if (range.intersectsNode(n)) {
          var a = n === range.startContainer ? range.startOffset : 0;
          var b = n === range.endContainer ? range.endOffset : n.length;
          if (b > a) {
            if (s < 0) s = pos + a;
            e = pos + b;
          }
        }
        pos += n.length;
      });
      if (s < 0) return;
      var full = blockText(el);
      while (s < e && /\s/.test(full.charAt(s))) s++;
      while (e > s && /\s/.test(full.charAt(e - 1))) e--;
      if (e > s) segs.push({ p: Number(el.getAttribute("data-para")), s: s, e: e, t: full.slice(s, e) });
    });
    return segs;
  }

  // 在段落的 [s, e) 範圍畫上螢光（跨過單字的 <span> 時，每個文字節點各包一個 <mark>）
  function markRange(el, s, e, id) {
    var pos = 0, pieces = [];
    textNodesIn(el).forEach(function (n) {
      var a = Math.max(s, pos), b = Math.min(e, pos + n.length);
      if (b > a) pieces.push([n, a - pos, b - pos]);
      pos += n.length;
    });
    pieces.forEach(function (x) {
      var node = x[0];
      if (x[2] < node.length) node.splitText(x[2]);
      if (x[1] > 0) node = node.splitText(x[1]);
      var mark = h.el("mark", { className: "hl", "data-note": id });
      node.parentNode.insertBefore(mark, node);
      mark.appendChild(node);
    });
  }

  function unmark(body, id) {
    body.querySelectorAll('mark[data-note="' + id + '"]').forEach(function (m) {
      var parent = m.parentNode;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
  }

  function applyNote(body, n) {
    (n.segs || []).forEach(function (seg) {
      var el = body.querySelector('[data-para="' + seg.p + '"]');
      if (!el) return;
      var full = blockText(el);
      var s = seg.s, e = seg.e;
      // 文章內容稍有變動時，改用文字找位置；找不到就不畫（筆記本裡還是看得到）
      if (full.slice(s, e) !== seg.t) {
        s = full.indexOf(seg.t);
        if (s < 0) return;
        e = s + seg.t.length;
      }
      markRange(el, s, e, n.id);
    });
  }

  function applyNotes(body, link, focusId) {
    if (!readerCtx || readerCtx.body !== body) return;
    getNotes().forEach(function (n) { if (n.link === link) applyNote(body, n); });
    if (focusId) {
      var m = body.querySelector('mark[data-note="' + focusId + '"]');
      if (m) setTimeout(function () { m.scrollIntoView({ block: "center", behavior: "smooth" }); }, 50);
    }
  }

  function highlightBar() {
    var mark = h.el("button", { type: "button", className: "pill pill-accent", text: "🖍 畫重點" });
    var withNote = h.el("button", { type: "button", className: "pill", text: "📝 畫重點並加註記" });
    [mark, withNote].forEach(function (b) {
      // 桌機上按下按鈕時不要取消選取
      b.addEventListener("mousedown", function (e) { e.preventDefault(); });
    });
    mark.addEventListener("click", function () { saveHighlight(false); });
    withNote.addEventListener("click", function () { saveHighlight(true); });
    hlBar = h.el("div", { className: "hl-bar", hidden: "" }, [mark, withNote]);
    return hlBar;
  }

  function hideHighlightBar(now) {
    clearTimeout(hlHideTimer);
    if (now) {
      hlRange = null;
      if (hlBar) hlBar.hidden = true;
      return;
    }
    // 手機上點按鈕的瞬間選取會先被取消，所以晚一點再收起來
    hlHideTimer = setTimeout(function () { hideHighlightBar(true); }, 600);
  }

  document.addEventListener("selectionchange", function () {
    if (!readerCtx || !hlBar) return;
    var sel = window.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed) {
      var range = sel.getRangeAt(0);
      if (readerCtx.body.contains(range.commonAncestorContainer) && rangeToSegs(range, readerCtx.body).length) {
        clearTimeout(hlHideTimer);
        hlRange = range.cloneRange();
        hlBar.hidden = false;
        return;
      }
    }
    if (!hlBar.hidden) hideHighlightBar(false);
  });

  function saveHighlight(askNote) {
    var ctx = readerCtx;
    if (!ctx || !hlRange) return;
    var segs = rangeToSegs(hlRange, ctx.body);
    var sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    hideHighlightBar(true);
    if (!segs.length) return;
    var n = addNote({
      link: ctx.link, title: ctx.item.title, src: ctx.item.source || "", lang: ctx.lang,
      segs: segs, text: segs.map(function (x) { return x.t; }).join("\n"), note: ""
    });
    applyNote(ctx.body, n);
    if (askNote) showNoteSheet(n.id);
    else toast("已收進筆記本");
  }

  var toastEl = null, toastTimer = null;
  function toast(text) {
    if (!toastEl) {
      toastEl = h.el("div", { className: "toast", role: "status" });
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("is-on"); }, 1800);
  }

  // 點螢光的地方：看重點、寫註記、取消重點
  function showNoteSheet(id) {
    var n = findNote(id);
    if (!n) return;
    ensureSheet();
    sheet.hidden = false;
    var area = h.el("textarea", { className: "note-input", rows: "4", placeholder: "寫下你的想法（可以留白）", "aria-label": "註記" });
    area.value = n.note || "";
    var save = h.el("button", { type: "button", className: "pill pill-accent", text: "儲存" });
    save.addEventListener("click", function () {
      updateNote(id, { note: area.value.trim() });
      closeSheet();
      toast("已儲存註記");
    });
    var del = h.el("button", { type: "button", className: "pill", text: "取消重點" });
    del.addEventListener("click", function () {
      if (!confirm("取消這段重點？筆記本裡的這則也會刪除。")) return;
      removeNote(id);
      if (readerCtx) unmark(readerCtx.body, id);
      closeSheet();
    });
    sheetBody.replaceChildren(
      h.el("h3", { className: "sheet-word", text: "📒 重點" }),
      h.el("blockquote", { className: "note-quote" + (n.lang === "en" ? " en-text" : ""), text: n.text }),
      area,
      h.el("div", { className: "sheet-actions" }, [save, del])
    );
  }

  // 中文文章點螢光就打開註記；英文文章點單字仍然是查字典，從筆記本編輯註記
  document.addEventListener("click", function (e) {
    if (!readerCtx || readerCtx.lang === "en") return;
    var m = e.target.closest && e.target.closest("mark.hl");
    if (!m || !readerCtx.body.contains(m)) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    showNoteSheet(m.getAttribute("data-note"));
  });

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { toast("已複製"); }, function () { toast("無法複製"); });
    }
    toast("這個瀏覽器不支援複製");
    return Promise.resolve();
  }

  function renderNotes(container) {
    notesContainer = container;
    autoSync(10000);
    var notes = getNotes();
    var nodes = [];

    // 依文章分組，最近畫過重點的文章排前面
    var groups = [], byLink = {};
    notes.forEach(function (n) {
      if (!byLink[n.link]) {
        byLink[n.link] = { link: n.link, title: n.title, src: n.src, lang: n.lang, notes: [] };
        groups.push(byLink[n.link]);
      }
      byLink[n.link].notes.push(n);
    });

    nodes.push(h.el("li", { className: "vocab-intro" }, [
      h.el("p", { text: notes.length
        ? "共 " + notes.length + " 則重點，來自 " + groups.length + " 篇文章。"
        : "還沒有筆記。在「閱讀全文」畫面選取一段文字，按「🖍 畫重點」，就會收進這裡。" })
    ]));
    nodes.push(syncPanel(container, renderNotes));

    groups.forEach(function (g) {
      var head;
      if (readerKey() && canRead(g.link)) {
        head = h.el("button", { type: "button", className: "note-title link-btn", text: g.title });
        head.addEventListener("click", function () {
          openReader({ title: g.title, source: g.src }, g.link, g.lang, g.notes[0].id);
        });
      } else {
        head = h.el("a", { className: "note-title", href: g.link, target: "_blank", rel: "noopener noreferrer", text: g.title + " ↗" });
      }

      var items = g.notes.slice().sort(function (a, b) {
        var pa = a.segs && a.segs[0] ? a.segs[0].p * 1e6 + a.segs[0].s : 0;
        var pb = b.segs && b.segs[0] ? b.segs[0].p * 1e6 + b.segs[0].s : 0;
        return pa - pb;   // 同一篇文章照文章裡的順序排
      }).map(function (n) {
        var noteBox = h.el("div", { className: "note-own" });
        var fillOwn = function () {
          noteBox.replaceChildren();
          if (n.note) noteBox.appendChild(h.el("p", { className: "note-text", text: "💭 " + n.note }));
        };
        fillOwn();

        var edit = h.el("button", { type: "button", className: "pill", text: n.note ? "📝 改註記" : "📝 註記" });
        edit.addEventListener("click", function () {
          var area = h.el("textarea", { className: "note-input", rows: "3", placeholder: "寫下你的想法（可以留白）", "aria-label": "註記" });
          area.value = n.note || "";
          var save = h.el("button", { type: "button", className: "pill pill-accent", text: "儲存" });
          save.addEventListener("click", function () {
            updateNote(n.id, { note: area.value.trim() });
            renderNotes(container);
          });
          var cancel = h.el("button", { type: "button", className: "pill", text: "取消" });
          cancel.addEventListener("click", fillOwn);
          noteBox.replaceChildren(area, h.el("div", { className: "sync-actions" }, [save, cancel]));
          area.focus();
        });
        var copy = h.el("button", { type: "button", className: "pill", text: "📋 複製" });
        copy.addEventListener("click", function () {
          copyText(n.text + (n.note ? "\n💭 " + n.note : "") + "\n—— " + g.title + "（" + g.src + "）\n" + g.link);
        });
        var del = h.el("button", { type: "button", className: "pill", text: "刪除" });
        del.addEventListener("click", function () {
          if (!confirm("刪除這則重點？")) return;
          removeNote(n.id);
          renderNotes(container);
        });

        return h.el("div", { className: "note-item" }, [
          h.el("blockquote", { className: "note-quote" + (n.lang === "en" ? " en-text" : ""), text: n.text }),
          noteBox,
          h.el("div", { className: "note-actions" }, [
            h.el("time", { className: "note-time", datetime: n.added, title: h.fullTime(n.added), text: h.timeAgo(n.added) }),
            edit, copy, del
          ])
        ]);
      });

      nodes.push(h.el("li", { className: "card note-card" }, [
        h.el("div", { className: "card-body" }, [
          h.el("div", { className: "card-meta" }, [
            h.el("span", { className: "badge", text: g.src || "文章" }),
            g.lang === "en" ? h.el("span", { className: "badge badge-en", text: "EN" }) : null
          ]),
          head
        ].concat(items))
      ]));
    });

    container.replaceChildren.apply(container, nodes);
  }

  window.Learn = {
    init: function (helpers) { h = helpers; setTimeout(autoSync, 1500); },
    renderCard: renderCard,
    renderVocab: renderVocab,
    renderNotes: renderNotes,
    notesCount: function () { return getNotes().length; },
    canRead: canRead,
    hasReaderKey: function () { return !!readerKey(); },
    externalTag: externalTag,
    openReader: openReader,
    vocabCount: function () { return getVocab().length; }
  };
})();
