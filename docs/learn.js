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
    "tw.news.yahoo.com", "tw.stock.yahoo.com", "tw.sports.yahoo.com"];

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

  function prefetchAudio(word) {
    if (word in audioUrls) return Promise.resolve(audioUrls[word]);
    audioUrls[word] = "";
    return fetch("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(word))
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (data) {
        var urls = [];
        (Array.isArray(data) ? data : []).forEach(function (entry) {
          (entry.phonetics || []).forEach(function (ph) { if (ph.audio) urls.push(ph.audio); });
        });
        var url = urls.filter(function (u) { return /-us\.mp3$/.test(u); })[0] || urls[0] || "";
        audioUrls[word] = /^https:\/\//.test(url) ? url : "";
        return audioUrls[word];
      })
      .catch(function () { return ""; });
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

  function getVocab() {
    try { return JSON.parse(localStorage.getItem(VOCAB_KEY) || "[]"); } catch (e) { return []; }
  }

  function saveVocab(list) {
    localStorage.setItem(VOCAB_KEY, JSON.stringify(list));
    document.dispatchEvent(new CustomEvent("vocabchange"));
  }

  function hasWord(word) {
    return getVocab().some(function (v) { return v.w === word; });
  }

  function toggleWord(data) {
    var list = getVocab();
    var idx = list.findIndex(function (v) { return v.w === data.w; });
    if (idx === -1) list.unshift(data);
    else list.splice(idx, 1);
    saveVocab(list);
    return idx === -1;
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
          w: res.word, p: phonetic, t: meaning,
          ctx: context ? context.text : "", link: context ? context.link : "",
          added: new Date().toISOString()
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

  function wordify(text, query, onWord) {
    var frag = document.createDocumentFragment();
    var q = (query || "").toLowerCase();
    var pos = 0;
    var m;
    WORD_RE.lastIndex = 0;
    while ((m = WORD_RE.exec(text)) !== null) {
      if (m.index > pos) frag.appendChild(document.createTextNode(text.slice(pos, m.index)));
      var w = m[0];
      var span = h.el("span", { className: "w", "data-w": w, text: w });
      if (q && w.toLowerCase().indexOf(q) !== -1) span.classList.add("match");
      span.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        onWord(e.currentTarget.getAttribute("data-w"));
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

  function closeReader(fromHistory) {
    if (!reader || reader.hidden) return;
    stopSpeech();
    closeSheet();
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
      onSaved();
    });
    return h.el("div", { className: "key-box" }, [
      h.el("p", { text: wrong
        ? "密碼不正確，請再試一次。"
        : "閱讀全文只限網站擁有者使用。如果你是擁有者，請輸入閱讀密碼（只需要輸入一次）。" }),
      form
    ]);
  }

  function openReader(item, link, lang) {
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

    var context = function () { return { text: item.title, link: link }; };
    var onWord = function (w) { showWord(w, context()); };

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
    var hint = h.el("p", { className: "reader-hint", text: "點任何單字查中文；虛線底線是較難的字。朗讀沒有聲音時，請確認手機沒有開啟靜音模式。" });

    var article = h.el("article", { className: "reader-article container" + (english ? "" : " reader-zh") }, [
      h.el("div", { className: "card-meta" }, [
        h.el("span", { className: "badge", text: item.source }),
        english ? h.el("span", { className: "badge badge-en", text: "EN" }) : null
      ]),
      title,
      english ? hint : null,
      body
    ]);
    reader.replaceChildren(bar, article);
    if (english) markHard(title);
    load();

    function load() {
    body.replaceChildren(h.el("p", { className: "sheet-loading", text: "正在載入全文…" }));
    loadArticle(link).then(function (data) {
      if (reader.hidden) return;
      var paras = [];
      if (!english) {
        var zh = data.paragraphs.map(function (text) { return h.el("p", { className: "reader-p", text: text }); });
        zh.push(sourceNote());
        body.replaceChildren.apply(body, zh);
        return;
      }
      var nodes = data.paragraphs.map(function (text, index) {
        var play = h.el("button", { type: "button", className: "para-play", "aria-label": "朗讀這一段", text: "▶" });
        var p = h.el("p", { className: "reader-p en-text" }, [play]);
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

  function renderCard(item, query) {
    var levels = item.levels && item.levels.length ? item.levels : null;
    var current = levels
      ? (levels.filter(function (l) { return l.level === preferredLevel(); })[0] || levels[0])
      : { link: item.link, summary: item.summary };

    var context = function () { return { text: item.title, link: current.link }; };
    var onWord = function (w) { showWord(w, context()); };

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

  var hideMeaning = false;

  function renderVocab(container) {
    var list = getVocab();
    var nodes = [];

    var intro = h.el("li", { className: "vocab-intro" }, [
      h.el("p", { text: list.length
        ? "共 " + list.length + " 個單字，存在這支手機的瀏覽器裡。"
        : "還沒有收藏的單字。到「英文」分頁點任何一個單字，就能查中文並加入生字本。" })
    ]);
    if (list.length) {
      var toggle = h.el("button", { type: "button", className: "pill", "aria-pressed": String(hideMeaning),
        text: hideMeaning ? "顯示中文" : "遮住中文（自我測驗）" });
      toggle.addEventListener("click", function () { hideMeaning = !hideMeaning; renderVocab(container); });
      intro.appendChild(toggle);
    }
    nodes.push(intro);

    list.slice(0, 30).forEach(function (v) { prefetchAudio(v.w); });

    list.forEach(function (v) {
      var speakBtn = h.el("button", { type: "button", className: "pill", text: "🔊" , "aria-label": "發音" });
      speakBtn.addEventListener("click", function () { sayWord(v.w, speakBtn); });
      var removeBtn = h.el("button", { type: "button", className: "pill", text: "移除" });
      removeBtn.addEventListener("click", function () {
        saveVocab(getVocab().filter(function (x) { return x.w !== v.w; }));
        renderVocab(container);
      });

      var meaning = h.el("div", { className: "vocab-meaning" + (hideMeaning ? " is-hidden" : "") });
      (v.t || "").split("\n").forEach(function (line) { meaning.appendChild(h.el("p", { text: line })); });
      if (hideMeaning) {
        meaning.setAttribute("title", "點一下顯示");
        meaning.addEventListener("click", function () { meaning.classList.remove("is-hidden"); });
      }

      var ctx = null;
      if (v.ctx) {
        ctx = h.el("p", { className: "vocab-ctx" });
        var a = h.isHttp(v.link)
          ? h.el("a", { href: v.link, target: "_blank", rel: "noopener noreferrer" })
          : h.el("span");
        // 例句裡把這個字標出來
        var idx = v.ctx.toLowerCase().indexOf(v.w.toLowerCase());
        if (idx === -1) a.textContent = v.ctx;
        else {
          a.appendChild(document.createTextNode(v.ctx.slice(0, idx)));
          a.appendChild(h.el("mark", { text: v.ctx.slice(idx, idx + v.w.length) }));
          a.appendChild(document.createTextNode(v.ctx.slice(idx + v.w.length)));
        }
        ctx.appendChild(a);
      }

      nodes.push(h.el("li", { className: "card vocab-card" }, [
        h.el("div", { className: "card-body" }, [
          h.el("div", { className: "vocab-head" }, [
            h.el("h2", { className: "vocab-word", text: v.w }),
            v.p ? h.el("span", { className: "sheet-phonetic", text: "/" + v.p + "/" }) : null,
            h.el("span", { className: "vocab-actions" }, [speakBtn, removeBtn])
          ]),
          meaning,
          ctx
        ])
      ]));
    });

    container.replaceChildren.apply(container, nodes);
  }

  window.Learn = {
    init: function (helpers) { h = helpers; },
    renderCard: renderCard,
    renderVocab: renderVocab,
    canRead: canRead,
    hasReaderKey: function () { return !!readerKey(); },
    openReader: openReader,
    vocabCount: function () { return getVocab().length; }
  };
})();
