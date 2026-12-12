(function () {
  "use strict";

  var DATA_URL = "data/news.json";
  var PAGE_SIZE = 30;
  var REFRESH_MS = 10 * 60 * 1000; // 每 10 分鐘重新讀取一次資料
  var CATEGORY_ORDER = ["即時", "政治", "國際", "英文", "財經", "科技", "科普", "文章", "體育", "娛樂"];
  var ALL = "全部";
  var VOCAB = "生字本";
  var NOTES = "筆記本";

  var state = {
    items: [],
    updated: null,
    category: decodeURIComponent(location.hash.slice(1)) || ALL,
    hidden: new Set(JSON.parse(localStorage.getItem("hiddenSources") || "[]")),
    query: "",
    shown: PAGE_SIZE
  };

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    categories: $("categories"),
    sources: $("sources"),
    list: $("list"),
    meta: $("meta"),
    empty: $("empty"),
    more: $("more"),
    search: $("search"),
    theme: $("theme-toggle"),
    vocabBtn: $("vocab-btn"),
    refresh: $("refresh-btn")
  };

  // ---------- 工具 ----------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "text") node.textContent = attrs[k];
        else if (k === "className") node.className = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  function isHttp(url) {
    return /^https?:\/\//i.test(url || "");
  }

  function timeAgo(iso) {
    var diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return "剛剛";
    if (diff < 3600) return Math.floor(diff / 60) + " 分鐘前";
    if (diff < 86400) return Math.floor(diff / 3600) + " 小時前";
    return Math.floor(diff / 86400) + " 天前";
  }

  function fullTime(iso) {
    return new Date(iso).toLocaleString("zh-TW", { hour12: false });
  }

  // 把文字中符合搜尋關鍵字的部分包上 <mark>，全程使用 textContent，不會注入 HTML
  function highlight(text, query) {
    var frag = document.createDocumentFragment();
    if (!query) {
      frag.appendChild(document.createTextNode(text));
      return frag;
    }
    var lower = text.toLowerCase();
    var q = query.toLowerCase();
    var pos = 0;
    var idx;
    while ((idx = lower.indexOf(q, pos)) !== -1) {
      if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
      frag.appendChild(el("mark", { text: text.slice(idx, idx + q.length) }));
      pos = idx + q.length;
    }
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    return frag;
  }

  // ---------- 篩選 ----------

  function inCategory(item) {
    return state.category === ALL || item.category === state.category;
  }

  function matchesQuery(item) {
    if (!state.query) return true;
    var q = state.query.toLowerCase();
    var texts = [item.title, item.summary || ""];
    (item.levels || []).forEach(function (l) { texts.push(l.summary || ""); });
    return texts.some(function (t) { return t.toLowerCase().indexOf(q) !== -1; });
  }

  function filtered() {
    return state.items.filter(function (i) {
      return inCategory(i) && !state.hidden.has(i.source) && matchesQuery(i);
    });
  }

  // ---------- 繪製 ----------

  function renderCategories() {
    var present = new Set(state.items.map(function (i) { return i.category; }));
    var cats = [ALL].concat(CATEGORY_ORDER.filter(function (c) { return present.has(c); }));
    present.forEach(function (c) { if (cats.indexOf(c) === -1) cats.push(c); });
    cats.push(VOCAB, NOTES);
    if (cats.indexOf(state.category) === -1) state.category = ALL;

    els.categories.replaceChildren();
    els.categories.setAttribute("role", "tablist");
    cats.forEach(function (c) {
      var btn = el("button", {
        type: "button",
        className: "tab",
        role: "tab",
        "aria-selected": String(c === state.category),
        text: c === VOCAB ? "★ 生字本" + (window.Learn && Learn.vocabCount() ? " " + Learn.vocabCount() : "")
          : c === NOTES ? "📒 筆記本" + (window.Learn && Learn.notesCount() ? " " + Learn.notesCount() : "")
          : c
      });
      btn.addEventListener("click", function () {
        state.category = c;
        state.shown = PAGE_SIZE;
        history.replaceState(null, "", c === ALL ? location.pathname + location.search : "#" + encodeURIComponent(c));
        render();
      });
      els.categories.appendChild(btn);
    });
  }

  function renderSources() {
    var counts = {};
    state.items.forEach(function (i) {
      if (inCategory(i)) counts[i.source] = (counts[i.source] || 0) + 1;
    });
    var names = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });

    els.sources.replaceChildren();
    names.forEach(function (name) {
      var on = !state.hidden.has(name);
      var btn = el("button", {
        type: "button",
        className: "chip",
        "aria-pressed": String(on),
        title: on ? "點一下隱藏「" + name + "」" : "點一下顯示「" + name + "」"
      }, [
        document.createTextNode(name),
        el("span", { className: "count", text: " " + counts[name] })
      ]);
      btn.addEventListener("click", function () {
        if (state.hidden.has(name)) state.hidden.delete(name);
        else state.hidden.add(name);
        localStorage.setItem("hiddenSources", JSON.stringify(Array.from(state.hidden)));
        state.shown = PAGE_SIZE;
        render();
      });
      els.sources.appendChild(btn);
    });
  }

  function card(item) {
    if (item.lang === "en" && window.Learn) return Learn.renderCard(item, state.query);
    var link = el("a", { href: item.link, target: "_blank", rel: "noopener noreferrer" });
    link.appendChild(highlight(item.title, state.query));
    // 擁有者（已輸入閱讀密碼）點標題時，在 App 內閱讀全文；其他人照常開啟原網站
    link.addEventListener("click", function (e) {
      if (window.Learn && Learn.hasReaderKey() && Learn.canRead(item.link)) {
        e.preventDefault();
        Learn.openReader(item, item.link, "zh");
      }
    });

    var summary = null;
    if (item.summary) {
      summary = el("p", { className: "card-summary" });
      summary.appendChild(highlight(item.summary, state.query));
    }

    var thumb = null;
    if (isHttp(item.image)) {
      thumb = el("img", {
        className: "thumb",
        src: item.image,
        alt: "",
        loading: "lazy",
        referrerpolicy: "no-referrer"
      });
      thumb.addEventListener("error", function () { thumb.remove(); });
    }

    return el("li", { className: "card" }, [
      el("div", { className: "card-body" }, [
        el("div", { className: "card-meta" }, [
          el("span", { className: "badge", text: item.source }),
          window.Learn ? Learn.externalTag(item.link) : null,
          el("span", { text: item.category }),
          el("span", { text: "·" }),
          // 季刊（數學傳播）顯示哪一年第幾季，「幾個月前」對季刊沒有意義
          item.issue
            ? el("span", { text: item.issue })
            : el("time", { datetime: item.published, title: fullTime(item.published), text: timeAgo(item.published) })
        ]),
        el("h2", { className: "card-title" }, [link]),
        summary
      ]),
      thumb
    ]);
  }

  function renderList() {
    var items = filtered();
    var page = items.slice(0, state.shown);

    els.list.replaceChildren.apply(els.list, page.map(card));
    els.empty.hidden = items.length !== 0;
    els.more.hidden = items.length <= state.shown;
    els.more.textContent = "載入更多（還有 " + (items.length - state.shown) + " 則）";

    var meta = "共 " + items.length + " 則";
    if (state.updated) meta += "　·　資料更新於 " + timeAgo(state.updated) + "（" + fullTime(state.updated) + "）";
    els.meta.textContent = meta;
  }

  // 生字本、筆記本是個人頁面，不是新聞列表
  function isPersonal() {
    return state.category === VOCAB || state.category === NOTES;
  }

  function render() {
    renderCategories();
    var vocab = state.category === VOCAB;
    var notes = state.category === NOTES;
    els.vocabBtn.setAttribute("aria-pressed", String(vocab));
    document.body.classList.toggle("view-vocab", vocab);
    document.body.classList.toggle("view-notes", notes);
    if (vocab || notes) {
      els.sources.replaceChildren();
      els.meta.textContent = "";
      els.empty.hidden = true;
      els.more.hidden = true;
      if (window.Learn) {
        if (vocab) Learn.renderVocab(els.list);
        else Learn.renderNotes(els.list);
      }
      return;
    }
    renderSources();
    renderList();
  }

  // ---------- 資料 ----------

  var lastLoad = 0;

  function load() {
    lastLoad = Date.now();
    return fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) {
        state.items = (data.items || []).filter(function (i) { return i.title && isHttp(i.link); });
        state.updated = data.updated || null;
        // 生字本、筆記本頁面不要被自動更新打斷（但直接從網址打開時，第一次載入要畫出來）
        if (isPersonal() && state.rendered) renderCategories();
        else render();
        state.rendered = true;
      })
      .catch(function (err) {
        els.meta.textContent = "無法載入新聞資料（" + err.message + "）。如果是直接開啟檔案，請改用本機伺服器，見 README。";
      });
  }

  // ---------- 事件 ----------

  var searchTimer;
  els.search.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      state.query = els.search.value.trim();
      state.shown = PAGE_SIZE;
      if (isPersonal()) {
        state.category = ALL;
        history.replaceState(null, "", location.pathname + location.search);
        render();
      } else {
        renderList();
      }
    }, 150);
  });

  els.more.addEventListener("click", function () {
    state.shown += PAGE_SIZE;
    renderList();
  });

  var darkQuery = matchMedia("(prefers-color-scheme: dark)");

  function currentTheme() {
    return document.documentElement.dataset.theme || (darkQuery.matches ? "dark" : "light");
  }

  // 讓手機狀態列（theme-color）跟著目前的主題變色
  function syncThemeColor() {
    var color = currentTheme() === "dark" ? "#1b1e23" : "#ffffff";
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) {
      m.setAttribute("content", color);
    });
  }

  els.theme.addEventListener("click", function () {
    var next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
    syncThemeColor();
  });

  if (darkQuery.addEventListener) darkQuery.addEventListener("change", syncThemeColor);
  syncThemeColor();

  // 手動重新整理：轉圈至少 0.6 秒，讓人看得出有在讀取
  els.refresh.addEventListener("click", function () {
    if (els.refresh.classList.contains("spinning")) return;
    els.refresh.classList.add("spinning");
    els.refresh.setAttribute("aria-busy", "true");
    var minSpin = new Promise(function (resolve) { setTimeout(resolve, 600); });
    Promise.all([load(), minSpin]).then(function () {
      els.refresh.classList.remove("spinning");
      els.refresh.removeAttribute("aria-busy");
    });
  });

  els.vocabBtn.addEventListener("click", function () {
    location.hash = "#" + encodeURIComponent(VOCAB);
    window.scrollTo(0, 0);
  });

  // 收藏或移除單字時更新分頁上的數字
  document.addEventListener("vocabchange", renderCategories);
  document.addEventListener("noteschange", renderCategories);
  // 輸入閱讀密碼後重畫列表，更新「↗ 原網站」標記
  document.addEventListener("readerkeychange", function () { if (!isPersonal()) renderList(); });

  window.addEventListener("hashchange", function () {
    state.category = decodeURIComponent(location.hash.slice(1)) || ALL;
    state.shown = PAGE_SIZE;
    render();
  });

  // 按 / 快速聚焦搜尋框
  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== els.search) {
      e.preventDefault();
      els.search.focus();
    }
  });

  if (window.Learn) Learn.init({ el: el, timeAgo: timeAgo, fullTime: fullTime, isHttp: isHttp });

  load();
  setInterval(load, REFRESH_MS);

  // App 從背景回到前景時，如果資料超過 10 分鐘就重新讀取
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && state.updated &&
        Date.now() - lastLoad > REFRESH_MS) {
      load();
    }
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }
})();
