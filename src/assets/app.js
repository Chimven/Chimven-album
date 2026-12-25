/* ============================================================
   相簿 · 前端逻辑（零依赖，与博客 app.js 同一套骨架）
   页面：home（封面→照片时间线）· collection（集合）· album（相册+灯箱）· 404
   数据来自 photos.json（构建内联 + fetch 兜底）；设置：主题/动效/图片大小/排版宽度
   ============================================================ */
"use strict";
(function () {

  /* ---------- 小工具 ---------- */
  const $  = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
  const fmtDate = (iso) => {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(iso || ""));
    if (!m) return String(iso || "");
    return parseInt(m[1], 10) + " 年 " + parseInt(m[2], 10) + " 月 " + parseInt(m[3], 10) + " 日";
  };
  // 优先用 EXIF 拍摄时刻（takenAt）排新→旧；旧数据没有 takenAt 时回退日期。
  const captureStamp = (x) => {
    const t = Date.parse((x && (x.takenAt || x.date)) || "");
    return Number.isFinite(t) ? t : 0;
  };
  const rafThrottle = (fn) => {
    let raf = 0;
    return (...args) => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; fn(...args); });
    };
  };

  /* ---------- 图标（内联 SVG） ---------- */
  const I = (paths) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + paths + "</svg>";
  const ICONS = {
    menu:  I('<path d="M4 7h16M4 12h16M4 17h16"/>'),
    gear:  I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/>'),
    home:  I('<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/>'),
    back:  I('<path d="M15 5l-7 7 7 7"/>'),
    close: I('<path d="M6 6l12 12M18 6L6 18"/>'),
    prev:  I('<path d="M14.5 5.5 8 12l6.5 6.5"/>'),
    next:  I('<path d="M9.5 5.5 16 12l-6.5 6.5"/>'),
    live:  I('<path d="M8.2 5.6v12.8L19 12z"/>'),
    jump:  I('<path d="M8 16l8-8M9 8h7v7"/>'),
    more:  I('<path d="M5 12h.01M12 12h.01M19 12h.01"/>'),
    pick:  I('<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="m8 12.2 2.6 2.6 4.9-5.1"/>'),
    info:  I('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.3M12 7.9h.01"/>'),
    download: I('<path d="M12 4v11m0 0 4.2-4.2M12 15 7.8 10.8M5 19.5h14"/>'),
    share: I('<path d="M12 15V4.5m0 0L8 8.5m4-4 4 4M5 13.5V19h14v-5.5"/>')
  };

  const BLOG_URL = "https://chimven.github.io/";
  const state = { data: null, cell: 100, feedw: 1040, homePhotos: [], albumPhotos: [], colPhotos: [] };

  /* ---------- 数据加载：内联 <script id="album-data"> 优先，fetch 三次重试兜底 ---------- */
  function parseData(text) {
    const d = JSON.parse(text);
    if (!d || typeof d !== "object" || !Array.isArray(d.albums)) throw new Error("photos.json 结构不合法");
    d.site = d.site || {};
    d.site.links = Array.isArray(d.site.links) ? d.site.links : [];
    d.albums.forEach((a) => {
      if (Array.isArray(a.photos)) a.photos.sort((x, y) => captureStamp(y) - captureStamp(x));
    });
    d.albums.sort((a, b) => captureStamp(b) - captureStamp(a));
    return d;
  }
  function loadData() {
    const inline = document.getElementById("album-data");
    if (inline) {
      try { return Promise.resolve(parseData(inline.textContent)); } catch (e) { /* 空标记：走 fetch */ }
    }
    const attempt = (n) => fetch("photos.json", { cache: "no-cache" })
      .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(parseData)
      .catch((err) => n < 3
        ? new Promise((res) => setTimeout(res, 400 * n)).then(() => attempt(n + 1))
        : Promise.reject(err));
    return attempt(1);
  }

  /* ---------- 设置：主题 / 动效 / 图片大小 / 排版宽度 ---------- */
  const THEME_KEY = "album-theme", MOTION_KEY = "album-motion";
  const CELL_KEY = "album-cell", FEED_KEY = "album-feedw";
  const CELL_MIN = 72, CELL_MAX = 160, CELL_DEF = 100;
  const FEED_MIN = 640, FEED_MAX = 1680, FEED_DEF = 1040;

  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") || "auto";
  }
  function setTheme(t) {
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
    if (t === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", t);
    syncSettingsUI();
  }
  function motionOn() { return !document.documentElement.classList.contains("motion-off"); }
  function setMotion(on) {
    try { localStorage.setItem(MOTION_KEY, on ? "1" : "0"); } catch (e) {}
    document.documentElement.classList.toggle("motion-off", !on);
    document.body.classList.toggle("motion-off", !on);
    syncSettingsUI();
  }
  function loadFeedSettings() {
    let c = NaN, w = NaN;
    try {
      c = parseInt(localStorage.getItem(CELL_KEY), 10);
      w = parseInt(localStorage.getItem(FEED_KEY), 10);
    } catch (e) {}
    state.cell = c >= CELL_MIN && c <= CELL_MAX ? c : CELL_DEF;
    state.feedw = w >= FEED_MIN && w <= FEED_MAX ? w : FEED_DEF;
  }
  function applyFeedVars() {
    const rs = document.documentElement.style;
    rs.setProperty("--cell", state.cell + "px");
    rs.setProperty("--feed-w", state.feedw + "px");
  }
  function hasPref(key) { try { return localStorage.getItem(key) !== null; } catch (e) { return false; } }
  function applyCell(v) {
    if (v == null) { try { localStorage.removeItem(CELL_KEY); } catch (e) {} state.cell = CELL_DEF; }
    else {
      state.cell = Math.min(CELL_MAX, Math.max(CELL_MIN, Math.round(Number(v) || CELL_DEF)));
      try { localStorage.setItem(CELL_KEY, String(state.cell)); } catch (e) {}
    }
    applyFeedVars();
    syncSettingsUI();
    if (document.body.dataset.page === "home") measure();
  }
  function applyWidth(v) {
    if (v == null) { try { localStorage.removeItem(FEED_KEY); } catch (e) {} state.feedw = FEED_DEF; }
    else {
      state.feedw = Math.min(FEED_MAX, Math.max(FEED_MIN, Math.round(Number(v) || FEED_DEF)));
      try { localStorage.setItem(FEED_KEY, String(state.feedw)); } catch (e) {}
    }
    applyFeedVars();
    syncSettingsUI();
    if (document.body.dataset.page === "home") measure();
  }

  /* bfcache 会把上一页连同旧主题、动效和滑块变量原样恢复。
     后退 / 前进时以 localStorage 中最新的设置为准，覆盖恢复出来的旧效果。 */
  function syncSettingsFromStorage() {
    let theme = "auto", motion = true;
    try {
      const t = localStorage.getItem(THEME_KEY);
      if (t === "light" || t === "dark") theme = t;
      motion = localStorage.getItem(MOTION_KEY) !== "0";
    } catch (e) {}
    if (theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.classList.toggle("motion-off", !motion);
    document.body.classList.toggle("motion-off", !motion);
    loadFeedSettings();
    applyFeedVars();
    syncSettingsUI();
    if (document.body.dataset.page === "home") measure();
  }

  function moveThumb(groupId, value) {
    const group = document.getElementById(groupId);
    if (!group) return;
    const active = group.querySelector('.pill[data-v="' + value + '"]');
    const thumb = group.querySelector(".pill-thumb");
    if (!active || !thumb) return;
    thumb.style.width = active.offsetWidth + "px";
    thumb.style.transform = "translateX(" + active.offsetLeft + "px)";
    thumb.style.opacity = "1";
  }
  function syncSlider(id, min, max, valId, v, custom) {
    const el = document.getElementById(id);
    if (!el) return;
    const n = Math.min(max, Math.max(min, v));
    el.value = String(n);
    el.style.setProperty("--p", String((n - min) / (max - min)));
    const text = custom ? n + " px" : "默认";
    el.setAttribute("aria-valuetext", text);
    const lab = document.getElementById(valId);
    if (lab) lab.textContent = text;
  }
  function syncSettingsUI() {
    const st = currentTheme();
    $$("#pillTheme .pill").forEach((b) => b.classList.toggle("on", b.dataset.v === st));
    const cellCustom = hasPref(CELL_KEY), feedCustom = hasPref(FEED_KEY);
    syncSlider("sizeSlider", CELL_MIN, CELL_MAX, "cellVal", state.cell, cellCustom);
    syncSlider("widthSlider", FEED_MIN, FEED_MAX, "widthVal", state.feedw, feedCustom);
    for (const [sel, on] of [["#cellLabel", cellCustom], ["#cellVal", cellCustom], ["#widthLabel", feedCustom], ["#widthVal", feedCustom]]) {
      const el = $(sel); if (el) el.classList.toggle("show", on);
    }
    const sw = $("#switchMotion"); if (sw) sw.classList.toggle("on", motionOn());
    requestAnimationFrame(() => moveThumb("pillTheme", st));
  }

  function initSettings() {
    const sheet = $("#sheet"), bar = $("#sheetBar"), scroll = $("#sheetScroll"), bd = $("#sheetBd");
    if (!sheet || !bar) return;
    $("#btnCloseSheet").addEventListener("click", () => toggleSheet(false));
    bd.addEventListener("click", () => toggleSheet(false));
    // 点击标题栏切换短/长卡片（避开 × 按钮）
    bar.addEventListener("click", (e) => {
      if (e.target.closest("#btnCloseSheet")) return;
      sheet.classList.toggle("expanded");
    });

    // 手势：上滑展开；长卡顶部下滑先收为短卡片，短卡片再下滑则关闭
    let ty = null;
    sheet.addEventListener("touchstart", (e) => {
      ty = null;
      // 只认从标题栏起手的单指拖动：内容区里的按钮、滑杆与滚动都不能改变卡片状态。
      if (e.touches.length !== 1) return;
      if (!e.target.closest("#sheetBar") || e.target.closest("#btnCloseSheet")) return;
      ty = e.touches[0].clientY;
    }, { passive: true });
    sheet.addEventListener("touchend", (e) => {
      if (ty === null) return;
      const dy = e.changedTouches[0].clientY - ty;
      ty = null;
      if (dy < -42) sheet.classList.add("expanded");
      else if (dy > 42) {
        if (sheet.classList.contains("expanded") && scroll.scrollTop <= 2) sheet.classList.remove("expanded");
        else if (!sheet.classList.contains("expanded")) toggleSheet(false);
      }
    }, { passive: true });
    sheet.addEventListener("touchcancel", () => { ty = null; }, { passive: true });

    // 滚轮：下滚看更多（展开）、上滚收起；内容区可滚时优先滚内容，到边界才切换卡片状态
    let wheelLock = 0;
    sheet.addEventListener("wheel", (e) => {
      const now = Date.now();
      const expanded = sheet.classList.contains("expanded");
      const inScroll = scroll.contains(e.target) && getComputedStyle(scroll).overflowY === "auto";
      const canScrollDown = inScroll && scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - 1;
      const canScrollUp = inScroll && scroll.scrollTop > 1;
      if (e.deltaY > 0) {
        if (canScrollDown) return;
        if (!expanded && now - wheelLock > 350) { sheet.classList.add("expanded"); wheelLock = now; }
      } else if (e.deltaY < 0) {
        if (canScrollUp) return;
        if (expanded) {
          if (now - wheelLock > 350) { sheet.classList.remove("expanded"); wheelLock = now; }
        } else toggleSheet(false);
      }
      e.preventDefault();
    }, { passive: false });

    $$("#pillTheme .pill").forEach((b) => b.addEventListener("click", () => setTheme(b.dataset.v)));
    const sizeEl = $("#sizeSlider");
    if (sizeEl) sizeEl.addEventListener("input", () => applyCell(sizeEl.value));
    const widthEl = $("#widthSlider");
    if (widthEl) widthEl.addEventListener("input", () => applyWidth(widthEl.value));
    // 行首标题与行尾数值都可点重置（仅在存了自定义偏好时显示可点样式）
    for (const id of ["#cellLabel", "#cellVal"]) $(id).addEventListener("click", () => applyCell(null));
    for (const id of ["#widthLabel", "#widthVal"]) $(id).addEventListener("click", () => applyWidth(null));
    $("#switchMotion").addEventListener("click", () => setMotion(!motionOn()));
    window.addEventListener("resize", rafThrottle(() => moveThumb("pillTheme", currentTheme())));
  }

  /* ---------- 全局框架：FAB / 抽屉 / 设置面板 / 灯箱 / 转场遮罩 ---------- */
  function fabClass(icon, pos) {
    if (pos === "left") return icon === "menu" ? "fab-menu" : icon === "back" ? "fab-back" : "fab-home";
    return icon === "more" ? "fab-more" : "fab-settings";
  }
  /* ============ 全站液态玻璃控件层 ============
     给控件加 .lg（CSS 里的材质类），再在 Chromium 中为每块玻璃生成
     独立的圆角矩形 SDF 位移贴图（url(#lgLensN) 背景滤镜）：
     中心保持原样，贴近边缘的一圈向内采样，形成克制的凸透镜折射。
     blur 放在 url() 之后，否则折射会被先抹平。
     非 Chromium 只保留 CSS 磨砂 + 半透明玻璃底。 */
  /* 设置 / 更新面板及其中控件保持普通高斯模糊：不注入 SVG 位移滤镜，少占 GPU。 */
  const LG_SELECTOR = ".fab, .drawer, .morecard, .more-item, .lb-btn, .lb-orig, .sel-cancel, .sel-act, .sel-top, .sel-sheet";

  function initLiquidGlass() {
    function tag(root) {
      if (!root || root.nodeType !== 1) return;
      if (root.matches(LG_SELECTOR)) root.classList.add("lg");
      root.querySelectorAll(LG_SELECTOR).forEach((el) => el.classList.add("lg"));
    }
    tag(document.documentElement);

    let ensure = null;
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        tag(n);
        if (ensure) ensure(n);
      }
    }).observe(document.body, { childList: true, subtree: true });

    try {
      const uad = navigator.userAgentData;
      const chromium = !!window.chrome ||
        !!(uad && Array.isArray(uad.brands) && uad.brands.some((b) => /Chromium/i.test(b.brand)));
      if (!chromium || !CSS.supports("backdrop-filter", "url(#liquidLens)")) return;

      const NS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("width", "0"); svg.setAttribute("height", "0");
      svg.style.cssText = "position:absolute;width:0;height:0;pointer-events:none;overflow:hidden";
      document.body.appendChild(svg);

      const specs = new Map();
      let seq = 0, pending = 0;
      const queued = new Set();

      function roundRectSdf(px, py, w, h, rr) {
        const dx = Math.abs(px - w / 2) - (w / 2 - rr);
        const dy = Math.abs(py - h / 2) - (h / 2 - rr);
        return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - rr;
      }

      /* R/G 通道编码位移：0.5=不动；边缘向中心采样＝凸透镜放大。 */
      function lensMap(w, h, rr, edge, shift) {
        const S = 2, cw = Math.ceil(w * S), ch = Math.ceil(h * S);
        const cv = document.createElement("canvas");
        cv.width = cw; cv.height = ch;
        const g = cv.getContext("2d"), im = g.createImageData(cw, ch);
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
          const px = (x + .5) / S, py = (y + .5) / S;
          let ox = 0, oy = 0;
          const inside = -roundRectSdf(px, py, w, h, rr);
          if (inside < edge) {
            const t = Math.max(0, inside / edge), f = (1 - t) * (1 - t) * (1 - t * .35);
            const e = .5;
            const gx = (roundRectSdf(px + e, py, w, h, rr) - roundRectSdf(px - e, py, w, h, rr)) / (2 * e);
            const gy = (roundRectSdf(px, py + e, w, h, rr) - roundRectSdf(px, py - e, w, h, rr)) / (2 * e);
            const gl = Math.hypot(gx, gy) || 1;
            ox = -gx / gl * f * shift; oy = -gy / gl * f * shift;
          }
          const i = (y * cw + x) * 4;
          im.data[i] = Math.round(127.5 + ox / (2 * shift) * 255);
          im.data[i + 1] = Math.round(127.5 + oy / (2 * shift) * 255);
          im.data[i + 2] = 128; im.data[i + 3] = 255;
        }
        g.putImageData(im, 0, 0);
        return cv.toDataURL("image/png");
      }

      function drawLens(sp) {
        const w = sp.el.offsetWidth, h = sp.el.offsetHeight;
        if (!w || !h || (w === sp.w && h === sp.h)) return;
        sp.w = w; sp.h = h;
        const rr = parseFloat(getComputedStyle(sp.el).borderTopLeftRadius) || 0;
        const rad = Math.min(rr, w / 2, h / 2);
        /* 与博客同一套透镜手感：
           普通玻璃 = 软边贴图 .085 的强度（位移 ≈ 短边 4.25%）；
           面板 = 更宽的 12% 边缘带 + 长边 3% 的位移（更多卡片/多选小窗）。
           圆角矩形 SDF 仍按本元素真实圆角取样，比复用超椭圆贴图更贴合。 */
        const panel = sp.el.matches(".drawer, .morecard, .sel-sheet");
        const edge = panel
          ? Math.min(64, Math.max(5, Math.min(w, h) * .12), w / 2, h / 2)
          : Math.min(14, Math.max(3, Math.min(w, h) * .18), w / 2, h / 2);
        const shift = panel
          ? Math.min(16, Math.max(1.8, Math.max(w, h) * .03))
          : Math.max(1, Math.min(w, h) * .0425);
        sp.shift = shift;
        sp.filter.setAttribute("width", String(w));
        sp.filter.setAttribute("height", String(h));
        sp.mapEl.setAttribute("width", String(w));
        sp.mapEl.setAttribute("height", String(h));
        sp.disp.setAttribute("scale", String(shift * 2));
        const url = lensMap(w, h, rad, edge, shift);
        sp.mapEl.setAttribute("href", url);
        sp.mapEl.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", url);
      }

      function flush() {
        pending = 0;
        for (const el of queued) { const sp = specs.get(el); if (sp) drawLens(sp); }
        queued.clear();
      }
      const schedule = (el) => {
        queued.add(el);
        if (!pending) pending = requestAnimationFrame(flush);
      };
      const ro = window.ResizeObserver ? new ResizeObserver((entries) => {
        for (const e of entries) schedule(e.target);
      }) : null;

      function add(el) {
        if (specs.has(el)) return;
        const sp = { el, id: "lgLens" + (++seq), w: 0, h: 0, shift: 4 };
        const f = document.createElementNS(NS, "filter");
        f.setAttribute("id", sp.id);
        f.setAttribute("x", "0"); f.setAttribute("y", "0");
        f.setAttribute("width", "1"); f.setAttribute("height", "1");
        f.setAttribute("filterUnits", "userSpaceOnUse");
        f.setAttribute("color-interpolation-filters", "sRGB");
        const im = document.createElementNS(NS, "feImage");
        im.setAttribute("x", "0"); im.setAttribute("y", "0");
        im.setAttribute("width", "1"); im.setAttribute("height", "1");
        im.setAttribute("preserveAspectRatio", "none"); im.setAttribute("result", "map");
        const dm = document.createElementNS(NS, "feDisplacementMap");
        dm.setAttribute("in", "SourceGraphic"); dm.setAttribute("in2", "map");
        dm.setAttribute("scale", "8");
        dm.setAttribute("xChannelSelector", "R"); dm.setAttribute("yChannelSelector", "G");
        f.appendChild(im); f.appendChild(dm); svg.appendChild(f);
        sp.filter = f; sp.mapEl = im; sp.disp = dm;
        specs.set(el, sp);
        el.dataset.lens = "1";
        el.style.setProperty("--lg-lens", "url(#" + sp.id + ")");
        if (ro) ro.observe(el);
        drawLens(sp);
      }

      ensure = (root) => {
        if (!root || root.nodeType !== 1) return;
        if (root.matches(LG_SELECTOR)) add(root);
        root.querySelectorAll(LG_SELECTOR).forEach(add);
      };
      ensure(document.documentElement);
      document.documentElement.classList.add("lens-ok");

      if (!ro) {
        let pendingResize = 0;
        window.addEventListener("resize", () => {
          if (pendingResize) return;
          pendingResize = requestAnimationFrame(() => {
            pendingResize = 0;
            for (const sp of specs.values()) drawLens(sp);
          });
        });
      }
    } catch (e) { /* 折射不可用：保留纯磨砂 / 奶油兜底 */ }
  }

  function buildChrome() {
    const page = document.body.dataset.page;
    const fabs = [];
    if (page === "home") {
      fabs.push(["menu", "集合与相册", "left"], ["gear", "设置", "right"], ["more", "更多", "right"]);
    } else if (page === "collection") {
      fabs.push(["home", "返回首页", "left"], ["gear", "设置", "right"], ["more", "更多", "right"]);
    } else if (page === "album") {
      fabs.push(["gear", "设置", "right"], ["more", "更多", "right"]);
    } else if (page === "err") {
      fabs.push(["home", "返回首页", "left"]);
    }
    const box = document.createElement("div");
    box.id = "fabs";
    box.innerHTML = fabs.map(([icon, label, pos]) =>
      '<button class="fab liquid ' + fabClass(icon, pos) + '" data-act="' + icon + '" aria-label="' + label + '" title="' + label + '">' + ICONS[icon] + "</button>"
    ).join("");
    document.body.appendChild(box);
    box.addEventListener("click", (e) => {
      const btn = e.target.closest(".fab");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "menu") toggleDrawer(true);
      else if (act === "gear") toggleSheet(true);
      else if (act === "more") toggleMore();
      else if (act === "home") go("index.html");
    });

    // 相册集合抽屉（内容由 buildDrawer 填充）
    const bd = document.createElement("div");
    bd.className = "drawer-bd";
    document.body.appendChild(bd);
    const drawer = document.createElement("nav");
    drawer.className = "drawer";
    drawer.id = "drawer";
    drawer.innerHTML =
      '<div class="drawer-scroll">' +
      '<a class="drawer-title" id="drawerTitle" href="index.html">Chimven 的相簿</a>' +
      '<section class="drawer-sec"><h4>相册</h4><div id="drawerGroups"></div></section>' +
      '<section class="drawer-sec"><h4>更多</h4><div id="drawerLinks"></div></section>' +
      '</div>';
    document.body.appendChild(drawer);
    bd.addEventListener("click", () => toggleDrawer(false));

    // 设置面板（博客同款：短卡片 → 长卡片 detent，液态玻璃 + 拖动把手 + × 关闭）
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.id = "sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", "设置");
    sheet.innerHTML =
      '<div class="sheet-bd" id="sheetBd"></div>' +
      '<div class="sheet-panel liquid" id="sheetPanel">' +
        '<div class="sheet-bar" id="sheetBar">' +
          '<span class="drag-handle"></span>' +
          '<h3>设置</h3>' +
          '<button class="sheet-close" id="btnCloseSheet" aria-label="关闭">' + ICONS.close + '</button>' +
        '</div>' +
        '<div class="sheet-scroll" id="sheetScroll">' +
          '<div class="setting-row">' +
            '<span>主题</span>' +
            '<div class="pill-group" id="pillTheme">' +
              '<span class="pill-thumb" aria-hidden="true"></span>' +
              '<button class="pill" data-v="light">浅色</button>' +
              '<button class="pill" data-v="dark">深色</button>' +
              '<button class="pill" data-v="auto">系统</button>' +
            '</div>' +
          '</div>' +
          '<div class="setting-row slider-row">' +
            '<div class="slider-head">' +
              '<button class="slider-label" type="button" id="cellLabel" aria-label="重置图片大小" title="恢复默认">图片大小</button>' +
              '<span class="slider-head-r"><button class="slider-val" type="button" id="cellVal" aria-label="重置图片大小" title="恢复默认">默认</button></span>' +
            '</div>' +
            '<div class="slider-body">' +
              '<input type="range" class="sl" id="sizeSlider" min="72" max="160" step="4" value="100" aria-label="图片大小">' +
              '<div class="slider-scale" aria-hidden="true"><span>72px</span><span>160px</span></div>' +
            '</div>' +
          '</div>' +
          '<div class="setting-row slider-row desktop-only">' +
            '<div class="slider-head">' +
              '<button class="slider-label" type="button" id="widthLabel" aria-label="重置排版宽度" title="恢复默认">排版宽度<span class="row-note">仅电脑端</span></button>' +
              '<span class="slider-head-r"><button class="slider-val" type="button" id="widthVal" aria-label="重置排版宽度" title="恢复默认">默认</button></span>' +
            '</div>' +
            '<div class="slider-body">' +
              '<input type="range" class="sl" id="widthSlider" min="640" max="1680" step="40" value="1040" aria-label="排版宽度">' +
              '<div class="slider-scale" aria-hidden="true"><span>640px</span><span>1680px</span></div>' +
            '</div>' +
          '</div>' +
          '<div class="setting-row">' +
            '<span>界面动效</span>' +
            '<div class="switch" id="switchMotion" role="switch" aria-label="界面动效"></div>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(sheet);
    initSettings();

    // 「更多」方形毛玻璃卡片 + 多选模式（选择 → 底部小窗：下载 / 分享）
    initMore();
    initSelect();
    initUpdates();

    // 灯箱（全站单例，页面无关）
    LB.mount();

    // 全站控件统一液态玻璃：给按钮加 .lg，并为每块玻璃生成圆角折射贴图
    initLiquidGlass();

    // 页面转场遮罩（初始不透明，boot 完成后淡出）
    const veil = document.createElement("div");
    veil.className = "page-veil";
    veil.id = "pageVeil";
    document.body.appendChild(veil);

    setTheme(currentTheme());
    setMotion(motionOn());
  }

  /* ---------- 灯箱（全站单例）：计数图注 + 翻页 + 键盘 + 触摸滑动 ---------- */
  const LB = {
    lb: null, img: null, video: null, liveBtn: null, liveLabel: null, cap: null, capText: null, origBtn: null, photos: [], i: 0, cur: null, liveOn: false,
    mount() {
      if (this.lb) return;
      const lb = document.createElement("div");
      lb.className = "lightbox";
      lb.id = "lightbox";
      lb.innerHTML =
        '<button class="lb-btn lb-close" aria-label="关闭">' + ICONS.close + "</button>" +
        '<button class="lb-btn lb-prev" aria-label="上一张">' + ICONS.prev + "</button>" +
        '<button class="lb-btn lb-next" aria-label="下一张">' + ICONS.next + "</button>" +
        '<div class="lb-stage"><img class="lb-img" alt="">' +
        '<video class="lb-video" playsinline loop preload="metadata"></video>' +
        '<button class="lb-btn lb-live" type="button" aria-label="播放实况照片" hidden>' + ICONS.live + '<span>实况照片</span></button></div>' +
        '<p class="lb-cap"><span class="lb-cap-text"></span><a class="lb-orig" download hidden>下载原图</a></p>';
      document.body.appendChild(lb);
      this.lb = lb;
      this.img = lb.querySelector(".lb-img");
      this.video = lb.querySelector(".lb-video");
      this.liveBtn = lb.querySelector(".lb-live");
      this.liveLabel = this.liveBtn.querySelector("span");
      this.cap = lb.querySelector(".lb-cap");
      this.capText = this.cap.querySelector(".lb-cap-text");
      this.origBtn = this.cap.querySelector(".lb-orig");
      lb.querySelector(".lb-close").addEventListener("click", () => this.close());
      lb.querySelector(".lb-prev").addEventListener("click", () => this.show(this.i - 1));
      lb.querySelector(".lb-next").addEventListener("click", () => this.show(this.i + 1));
      this.liveBtn.addEventListener("click", (e) => { e.stopPropagation(); this.toggleLive(); });
      this.video.addEventListener("error", () => { if (this.liveOn) this.stopLive(); });
      lb.addEventListener("click", (e) => { if (e.target === lb || e.target.classList.contains("lb-stage")) this.close(); });
      document.addEventListener("keydown", (e) => {
        if (!lb.classList.contains("show")) return;
        if (e.key === "Escape") this.close();
        else if (e.key === "ArrowLeft") this.show(this.i - 1);
        else if (e.key === "ArrowRight") this.show(this.i + 1);
      });
      let tX = 0;
      lb.addEventListener("touchstart", (e) => { tX = e.touches[0].clientX; }, { passive: true });
      lb.addEventListener("touchend", (e) => {
        const dx = e.changedTouches[0].clientX - tX;
        if (dx > 44) this.show(this.i - 1);
        else if (dx < -44) this.show(this.i + 1);
      }, { passive: true });
    },
    updateLiveButton(label, aria) {
      if (!this.liveBtn) return;
      this.liveLabel.textContent = label;
      this.liveBtn.setAttribute("aria-label", aria);
    },
    stopLive() {
      this.liveOn = false;
      if (this.video) {
        this.video.pause();
        this.video.classList.remove("on");
        this.video.removeAttribute("src");
        this.video.removeAttribute("poster");
        try { this.video.load(); } catch (e) { /* 无媒体时忽略 */ }
      }
      if (this.img) this.img.style.display = "";
      if (this.liveBtn) {
        this.liveBtn.classList.remove("playing");
        this.updateLiveButton("实况照片", "播放实况照片");
      }
    },
    toggleLive() {
      const live = this.cur && this.cur.live;
      if (!live || !live.video) return;
      if (this.liveOn) { this.stopLive(); return; }
      this.liveOn = true;
      this.img.style.display = "none";
      this.video.poster = live.poster || this.cur.src || "";
      this.video.src = live.video;
      this.video.classList.add("on");
      this.liveBtn.classList.add("playing");
      this.updateLiveButton("返回静态", "返回静态照片");
      const started = this.video.play();
      if (started && started.catch) started.catch(() => this.stopLive());
    },
    show(n) {
      if (!this.photos.length || !this.lb) return;
      this.stopLive();
      this.i = (n + this.photos.length) % this.photos.length;
      const p = this.photos[this.i] || {};
      this.cur = p;
      if (p.src) { this.img.style.display = ""; this.img.dataset.retry = ""; delete this.img.dataset.retryBase; this.img.src = p.full || p.src; this.img.alt = p.caption || ""; }
      else { this.img.style.display = "none"; this.img.removeAttribute("src"); }
      const hasLive = Boolean(p.live && p.live.video);
      this.liveBtn.hidden = !hasLive;
      if (hasLive) this.video.poster = p.live.poster || p.src || "";
      this.capText.textContent = (this.i + 1) + " / " + this.photos.length +
        (p.caption ? " · " + p.caption : "") + (p.albumTitle ? " · " + p.albumTitle : "");
      const original = p.original || "";
      this.origBtn.hidden = !original;
      if (original) {
        this.origBtn.href = original;
        this.origBtn.download = original.split("/").pop() || "original";
      } else {
        this.origBtn.removeAttribute("href");
      }
    },
    open(list, n) {
      this.photos = list || [];
      if (!this.photos.length) return;
      this.show(n || 0);
      this.lb.classList.add("show");
      document.documentElement.classList.add("overlay-open");
    },
    close() {
      if (!this.lb) return;
      this.lb.classList.remove("show");
      document.documentElement.classList.remove("overlay-open");
      this.stopLive();
      this.img.removeAttribute("src");
      this.cur = null;
    }
  };

  function toggleDrawer(show) {
    const d = $("#drawer"), bd = $(".drawer-bd");
    if (!d) return;
    if (show) toggleMore(false);
    d.classList.toggle("show", show);
    bd.classList.toggle("show", show);
    document.documentElement.classList.toggle("overlay-open", show);
  }
  function toggleSheet(show) {
    const s = $("#sheet");
    if (!s) return;
    if (show) toggleMore(false);
    if (show) { s.classList.add("show"); s.classList.remove("expanded"); syncSettingsUI(); }
    else { s.classList.remove("show"); s.classList.remove("expanded"); }
    document.documentElement.classList.toggle("overlay-open", show);
  }

  /* ---------- 「更多」方形玻璃卡片 ---------- */
  let updatesOpen = null;   // 由 initUpdates() 赋值：打开「更新信息」面板
  function toggleMore(show) {
    const c = $("#moreCard");
    if (!c) return;
    const want = show === undefined ? !c.classList.contains("show") : Boolean(show);
    c.classList.toggle("show", want);
    const b = $(".fab-more");
    if (b) b.setAttribute("aria-expanded", want ? "true" : "false");
  }

  function initMore() {
    const box = document.createElement("div");
    box.className = "morecard";
    box.id = "moreCard";
    box.setAttribute("role", "menu");
    box.setAttribute("aria-label", "更多");
    box.innerHTML =
      '<button class="more-item" type="button" role="menuitem" data-more="select">' + ICONS.pick + '<span>选择</span></button>' +
      '<button class="more-item" type="button" role="menuitem" data-more="update">' + ICONS.info + '<span>更新信息</span></button>';
    document.body.appendChild(box);
    const btn = $(".fab-more");
    if (btn) {
      btn.setAttribute("aria-haspopup", "menu");
      btn.setAttribute("aria-expanded", "false");
      btn.setAttribute("aria-controls", "moreCard");
    }
    box.addEventListener("click", (e) => {
      const it = e.target.closest("[data-more]");
      if (!it) return;
      toggleMore(false);
      if (it.dataset.more === "select") enterSelect();
      else if (it.dataset.more === "update" && updatesOpen) updatesOpen();
    });
    document.addEventListener("pointerdown", (e) => {
      if (!box.classList.contains("show")) return;
      if (e.target.closest("#moreCard") || e.target.closest(".fab-more")) return;
      toggleMore(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && box.classList.contains("show")) toggleMore(false);
    });
  }

  /* ---------- 更新信息：底部玻璃面板（数据来自 src/updates.json → data.updates） ---------- */
  function initUpdates() {
    let ui = null;
    let lastFocus = null;

    function render() {
      const list = $("#updatesList", ui);
      if (!list) return;
      const items = (state.data && Array.isArray(state.data.updates)) ? state.data.updates : [];
      if (!items.length) {
        list.innerHTML = '<p class="updates-empty">暂无更新。</p>';
        return;
      }
      // 数组里每天只有一条日总结；标题下一段话写完当天全部变化。
      list.innerHTML = items.map((u, i) =>
        '<article class="update-item">' +
          '<div class="update-meta">' +
            '<time class="update-date" datetime="' + esc(u.date || "") + '">' + esc(String(u.date || "").replace(/-/g, ".")) + "</time>" +
            (i === 0 ? '<span class="update-badge">最新</span>' : "") +
          "</div>" +
          '<h4 class="update-title">' + esc(u.title || "") + "</h4>" +
          (u.text ? '<p class="update-text">' + esc(u.text) + "</p>" : "") +
        "</article>"
      ).join("");
    }

    function close() {
      if (!ui || !ui.classList.contains("show")) return;
      ui.classList.remove("show");
      document.documentElement.classList.remove("overlay-open");
      if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
      lastFocus = null;
    }

    function open() {
      if (!ui) {
        ui = document.createElement("div");
        ui.className = "sheet updates-sheet";
        ui.id = "updatesSheet";
        ui.setAttribute("role", "dialog");
        ui.setAttribute("aria-modal", "true");
        ui.setAttribute("aria-labelledby", "updatesTitle");
        ui.innerHTML =
          '<div class="sheet-bd" data-updates-close></div>' +
          '<div class="sheet-panel liquid">' +
            '<div class="sheet-bar">' +
              '<h3 id="updatesTitle">更新信息</h3>' +
              '<button class="sheet-close" type="button" aria-label="关闭更新信息" data-updates-close>' + ICONS.close + "</button>" +
            "</div>" +
            '<div class="sheet-scroll updates-scroll" id="updatesScroll">' +
              '<div class="updates-list" id="updatesList"></div>' +
            "</div>" +
          "</div>";
        document.body.appendChild(ui);
        ui.addEventListener("click", (e) => {
          if (e.target.closest("[data-updates-close]")) close();
        });
        document.addEventListener("keydown", (e) => {
          if (e.key === "Escape" && ui.classList.contains("show")) { e.preventDefault(); close(); }
        });
      }
      lastFocus = document.activeElement;
      render();
      ui.classList.add("show");
      document.documentElement.classList.add("overlay-open");
      const sc = $("#updatesScroll", ui); if (sc) sc.scrollTop = 0;
      const btn = $(".sheet-close", ui); if (btn) btn.focus();
    }

    updatesOpen = open;
  }

  /* ---------- 多选照片：勾选 → 底部小窗（下载 / 分享） ---------- */
  const SEL = { on: false, keys: new Set(), prevOpen: null, busy: false };
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function selList() {
    const page = document.body.dataset.page;
    if (page === "home") return state.homePhotos || [];
    if (page === "album") return state.albumPhotos || [];
    if (page === "collection") return state.colPhotos || [];
    return [];
  }
  function selKey(p) { return (p && (p.src || p.full || p.thumb)) || ""; }
  function photoOfCell(cell) {
    const raw = cell.dataset.gi != null ? cell.dataset.gi : cell.dataset.i;
    const i = parseInt(raw, 10);
    if (!(i >= 0)) return null;
    return selList()[i] || null;
  }
  function selectedPhotos() {
    return selList().filter((p) => p && SEL.keys.has(selKey(p)));
  }

  function expandForSelect() {
    const groups = $("#colGroups");
    if (!groups) return;
    SEL.prevOpen = Array.from(groups.querySelectorAll(".grp.open"));
    groups.querySelectorAll(".grp").forEach((g) => g.classList.add("open"));
  }
  function restoreAfterSelect() {
    const groups = $("#colGroups");
    if (groups && SEL.prevOpen) {
      groups.querySelectorAll(".grp").forEach((g) => g.classList.remove("open"));
      SEL.prevOpen.forEach((g) => g.classList.add("open"));
    }
    SEL.prevOpen = null;
  }

  function enterSelect() {
    const page = document.body.dataset.page;
    if (page !== "home" && page !== "album" && page !== "collection") return;
    if (!selList().length) { toast("这里还没有照片"); return; }
    SEL.on = true;
    SEL.keys.clear();
    document.body.classList.add("select-mode");
    if (page === "collection") expandForSelect();
    updateSelUI();
  }

  function exitSelect() {
    if (!SEL.on) return;
    SEL.on = false;
    SEL.keys.clear();
    document.body.classList.remove("select-mode", "has-sel");
    if (SEL.prevOpen) restoreAfterSelect();
    updateSelUI();
  }

  function togglePick(cell) {
    const p = photoOfCell(cell);
    const k = selKey(p);
    if (!k) return;
    if (SEL.keys.has(k)) SEL.keys.delete(k); else SEL.keys.add(k);
    updateSelUI();
  }

  function updateSelUI() {
    const n = SEL.keys.size;
    const c = $("#selCount");
    if (c) c.textContent = "已选 " + n + " 张";
    document.body.classList.toggle("has-sel", SEL.on && n > 0);
    $$("#feed .cell, #photoGrid .ph-card[data-i], .month-thumbs .cell").forEach((cell) => {
      const p = photoOfCell(cell);
      const on = !!(SEL.on && p && SEL.keys.has(selKey(p)));
      cell.classList.toggle("is-sel", on);
      if (SEL.on) cell.setAttribute("aria-pressed", on ? "true" : "false");
      else cell.removeAttribute("aria-pressed");
    });
  }

  let toastTimer = 0;
  function toast(msg, ms = 2600) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), ms);
  }

  /* 极简 ZIP（store 存储，不压缩）：把选中的原图打成一个包下载 */
  function buildZip(entries) {
    const enc = new TextEncoder();
    const chunks = [], central = [];
    const d = new Date();
    const time = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >>> 1)) & 0xFFFF;
    const date = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
    let offset = 0;
    for (const e of entries) {
      const name = enc.encode(e.name);
      const crc = crc32(e.data);
      const size = e.data.length;
      const head = new Uint8Array(30 + name.length);
      const hv = new DataView(head.buffer);
      hv.setUint32(0, 0x04034b50, true);
      hv.setUint16(4, 20, true);
      hv.setUint16(6, 0x0800, true);
      hv.setUint16(8, 0, true);
      hv.setUint16(10, time, true);
      hv.setUint16(12, date, true);
      hv.setUint32(14, crc, true);
      hv.setUint32(18, size, true);
      hv.setUint32(22, size, true);
      hv.setUint16(26, name.length, true);
      hv.setUint16(28, 0, true);
      head.set(name, 30);
      chunks.push(head, e.data);
      central.push({ name, crc, size, offset });
      offset += head.length + size;
    }
    let cdSize = 0;
    for (const c of central) {
      const h = new Uint8Array(46 + c.name.length);
      const v = new DataView(h.buffer);
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, 20, true);
      v.setUint16(8, 0x0800, true);
      v.setUint16(10, 0, true);
      v.setUint16(12, time, true);
      v.setUint16(14, date, true);
      v.setUint32(16, c.crc, true);
      v.setUint32(20, c.size, true);
      v.setUint32(24, c.size, true);
      v.setUint16(28, c.name.length, true);
      v.setUint32(42, c.offset, true);
      h.set(c.name, 46);
      chunks.push(h);
      cdSize += h.length;
    }
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, central.length, true);
    ev.setUint16(10, central.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    chunks.push(end);
    return new Blob(chunks, { type: "application/zip" });
  }

  async function fetchWithTimeout(url, responseType, timeoutMs = 60000, outerSignal) {
    for (let attempt = 0; ; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      const onOuterAbort = () => ctl.abort();
      if (outerSignal) {
        if (outerSignal.aborted) ctl.abort();
        else outerSignal.addEventListener("abort", onOuterAbort, { once: true });
      }
      try {
        const res = await fetch(url, { signal: ctl.signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        return responseType === "blob" ? await res.blob() : new Uint8Array(await res.arrayBuffer());
      } catch (err) {
        if (!err || err.name === "AbortError" || attempt > 0) throw err;
      } finally {
        clearTimeout(timer);
        if (outerSignal) outerSignal.removeEventListener("abort", onOuterAbort);
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  /* 原图动辄数 MB：不能按「整个响应必须在 60 秒内下完」计时，否则慢网必败。
     这里改看单次读包间隔（30 秒收不到任何字节才算掉线），并在网络抖动时
     对单张独立重试。任何一张最终失败都不再连坐整批，其余成功照片照样成包。 */
  const DOWNLOAD_STALL_MS = 30000;
  const DOWNLOAD_ATTEMPTS = 3;

  function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

  async function fetchBytesResilient(url) {
    let lastErr = null;
    for (let attempt = 0; attempt < DOWNLOAD_ATTEMPTS; attempt++) {
      const ctl = new AbortController();
      let stalled = false, timer = 0;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { stalled = true; ctl.abort(); }, DOWNLOAD_STALL_MS);
      };
      try {
        arm();
        const res = await fetch(url, { signal: ctl.signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        let data;
        if (res.body && typeof res.body.getReader === "function") {
          const reader = res.body.getReader();
          const chunks = [];
          let received = 0;
          for (;;) {
            arm();
            const part = await reader.read();
            if (part.done) break;
            if (part.value && part.value.length) { chunks.push(part.value); received += part.value.length; }
          }
          data = new Uint8Array(received);
          let at = 0;
          for (const chunk of chunks) { data.set(chunk, at); at += chunk.length; }
        } else {
          arm();
          data = new Uint8Array(await res.arrayBuffer());
        }
        clearTimeout(timer);
        return data;
      } catch (err) {
        clearTimeout(timer);
        lastErr = stalled ? Object.assign(new Error("download stalled"), { name: "TimeoutError" }) : err;
        if (attempt < DOWNLOAD_ATTEMPTS - 1) await delay(500 * (attempt + 1));
      }
    }
    throw lastErr || new Error("download failed");
  }

  function setSelActionsBusy(busy) {
    SEL.busy = !!busy;
    $$(".sel-act").forEach((b) => { b.disabled = SEL.busy; });
  }

  function uniqueZipNames(list) {
    const names = new Set();
    return list.map((p, i) => {
      const url = p.original || p.full || p.src;
      let base = "";
      try { base = decodeURIComponent((url.split("?")[0].split("/").pop()) || ""); } catch (err) { base = ""; }
      if (!base) base = "photo-" + (i + 1);
      let name = base, j = 1;
      while (names.has(name)) {
        const dot = base.lastIndexOf(".");
        name = dot > 0 ? base.slice(0, dot) + "-" + (++j) + base.slice(dot) : base + "-" + (++j);
      }
      names.add(name);
      return name;
    });
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) { /* 权限被拒时走下面的复制兜底 */ }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  /* 文件分享只在手机/平板上走系统面板；桌面浏览器直接复制链接，避免系统分享窗口卡住。 */
  function canNativeShare() {
    if (typeof navigator.share !== "function") return false;
    const ua = navigator.userAgent || "";
    const ipad = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
    return /Android|iPhone|iPad|iPod/i.test(ua) || ipad;
  }

  async function downloadSelected() {
    if (SEL.busy) return;
    const list = selectedPhotos();
    if (!list.length) return;
    const btn = $('.sel-act[data-sel-act="download"]');
    const label = btn ? btn.querySelector("span") : null;
    const names = uniqueZipNames(list);
    const entries = new Array(list.length);
    const failures = new Array(list.length);
    let next = 0, done = 0;
    setSelActionsBusy(true);
    if (label) label.textContent = "打包中…";
    try {
      const loadNext = async () => {
        while (next < list.length) {
          const i = next++;
          const p = list[i];
          const url = p.original || p.full || p.src;
          try {
            entries[i] = { name: names[i], data: await fetchBytesResilient(url) };
          } catch (err) {
            failures[i] = err;
            console.warn("照片打包失败", url, err);
          }
          done++;
          if (label) label.textContent = "打包中 " + done + "/" + list.length;
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, list.length) }, loadNext));
      const ok = entries.filter(Boolean);
      const failed = list.length - ok.length;
      if (!ok.length) throw failures.find(Boolean) || new Error("all photos failed");
      if (label) label.textContent = "正在压缩…";
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const blob = buildZip(ok);
      const now = new Date();
      const stamp = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = "相簿照片-" + stamp + ".zip";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      if (failed) {
        toast("已打包 " + ok.length + " 张，另有 " + failed + " 张下载失败；可再次点击重试", 6500);
      } else {
        toast("已把 " + entries.length + " 张照片打包为 ZIP");
      }
    } catch (err) {
      console.error(err);
      toast("打包失败，请稍后重试", 6000);
    } finally {
      if (label) label.textContent = "下载";
      setSelActionsBusy(false);
    }
  }

  async function shareSelected() {
    if (SEL.busy) return;
    const list = selectedPhotos();
    if (!list.length) return;
    const site = (state.data && state.data.site) || {};
    const title = site.title || document.title;
    const btn = $('.sel-act[data-sel-act="share"]');
    const label = btn ? btn.querySelector("span") : null;
    setSelActionsBusy(true);
    if (label) label.textContent = "准备中…";
    try {
      if (canNativeShare()) {
        try {
          let files = null;
          if (typeof navigator.canShare === "function") {
            const arr = await Promise.all(list.map(async (p) => {
              const url = p.full || p.src;
              const blob = await fetchWithTimeout(url, "blob", 60000);
              const raw = (p.original || url).split("/").pop() || "photo";
              const dot = raw.lastIndexOf(".");
              const stem = dot > 0 ? raw.slice(0, dot) : raw;
              return new File([blob], stem + ".webp", { type: blob.type || "image/webp" });
            }));
            if (navigator.canShare({ files: arr })) files = arr;
          }
          if (files && files.length) await navigator.share({ files, title });
          else await navigator.share({ title, url: location.href });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return;
          console.warn("原生分享不可用，改为复制链接", err);
        }
      }
      if (label) label.textContent = "复制中…";
      const links = list.map((p) => new URL(p.full || p.src, location.href).href).join("\n");
      const copied = await copyText(links);
      if (!copied) throw new Error("clipboard unavailable");
      toast("已复制 " + list.length + " 个照片链接");
    } catch (err) {
      console.error(err);
      toast("分享失败，请稍后重试");
    } finally {
      if (label) label.textContent = "分享";
      setSelActionsBusy(false);
    }
  }

  function initSelect() {
    const ui = document.createElement("div");
    ui.id = "selUi";
    ui.innerHTML =
      '<div class="sel-top">' +
        '<button class="sel-cancel" id="selCancel" type="button">取消</button>' +
        '<span class="sel-count" id="selCount" aria-live="polite">已选 0 张</span>' +
      '</div>' +
      '<div class="sel-sheet" id="selSheet" role="dialog" aria-label="已选照片操作">' +
        '<div class="sel-acts">' +
          '<button class="sel-act" type="button" data-sel-act="download">' + ICONS.download + '<span>下载</span></button>' +
          '<button class="sel-act" type="button" data-sel-act="share">' + ICONS.share + '<span>分享</span></button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ui);
    const t = document.createElement("div");
    t.className = "toast";
    t.id = "toast";
    t.setAttribute("role", "status");
    t.setAttribute("aria-live", "polite");
    document.body.appendChild(t);
    $("#selCancel").addEventListener("click", exitSelect);
    ui.addEventListener("click", (e) => {
      const b = e.target.closest("[data-sel-act]");
      if (!b) return;
      if (b.dataset.selAct === "download") downloadSelected();
      else if (b.dataset.selAct === "share") shareSelected();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && SEL.on) { e.preventDefault(); exitSelect(); }
    });
  }

  function buildDrawer(data) {
    const groups = $("#drawerGroups");
    const links = $("#drawerLinks");
    if (!groups) return;
    const dt = $("#drawerTitle");
    if (dt) dt.textContent = data.site.title || "Chimven 的相簿";
    if (!data.albums.length) {
      groups.innerHTML = '<p class="drawer-empty">（相册待添加）</p>';
    } else {
      // 年 → 月 → 该月照片小图导航（默认全部折叠，读者逐级展开）。
      // 分组与集合页共用同一份 timeline 和 photo.date，月份数字不会因相册归在一起。
      const photos = timeline(data);
      const byYear = new Map();
      for (const p of photos) {
        const d = String(p.date || "");
        const y = d.slice(0, 4) || "未分类";
        const mo = d.slice(5, 7) || "00";
        if (!byYear.has(y)) byYear.set(y, new Map());
        const ms = byYear.get(y);
        if (!ms.has(mo)) ms.set(mo, []);
        ms.get(mo).push(p);
      }
      const yKeys = [...byYear.keys()].sort((a, b) => b.localeCompare(a));
      // 年 / 月单位同轴：数字在固定槽内右对齐之后，年与月的字头才能落在同一条竖线上。
      const ym = (num, unit) => '<span class="grp-label"><span class="grp-num">' + esc(num) + '</span><span class="grp-unit">' + unit + "</span></span>";
      groups.innerHTML = yKeys.map((y) => {
        const ms = byYear.get(y);
        const mKeys = [...ms.keys()].sort((a, b) => b.localeCompare(a));
        return '<div class="grp"><button class="grp-head" type="button">' +
          (y === "未分类" ? esc(y) : ym(y, "年")) + "</button>" +
          '<div class="grp-body"><div class="grp-inner">' +
          mKeys.map((mo) => {
            const list = ms.get(mo);
            const monthText = mo === "00" ? "未标月份" : parseInt(mo, 10) + " 月";
            const targetable = /^\d{4}$/.test(y) && /^\d{2}$/.test(mo) && mo !== "00";
            return '<div class="grp grp-month">' +
              '<button class="grp-head" type="button">' + (mo === "00" ? "未标月份" : ym(parseInt(mo, 10), "月")) + "</button>" +
              '<div class="grp-body"><div class="grp-inner"><div class="drawer-months">' +
              list.map((p) => {
                const label = (y === "未分类" ? "" : y + " 年 ") + monthText;
                const img = p.src ? '<img src="' + esc(p.thumb || p.src) + '" alt="" loading="lazy">' : "";
                return targetable
                  ? '<a class="drawer-month" href="collection.html#month-' + y + '-' + mo + '" aria-label="前往集合 · ' + esc(label) + '">' + img + "</a>"
                  : '<span class="drawer-month">' + img + "</span>";
              }).join("") +
              "</div>" +
              "</div></div></div>";
          }).join("") +
          "</div></div></div>";
      }).join("");
      groups.addEventListener("click", (e) => {
        const head = e.target.closest(".grp-head");
        if (head) head.parentElement.classList.toggle("open");
      });
    }
    const more = [{ label: "集合", url: "collection.html" }]
      .concat(data.site.links.filter((l) => l && l.label && l.url));
    links.innerHTML = more.map((l) => '<a href="' + esc(l.url) + '">' + esc(l.label) + "</a>").join("");
  }

  /* ---------- 页面跳转（veil 转场 + 即时导航） ---------- */
  function revealPage() {
    const veil = $("#pageVeil");
    if (veil) veil.classList.add("hidden");
  }
  function openCollectionHash() {
    if (document.body.dataset.page !== "collection") return;
    let targetMonth = "";
    try {
      const hash = decodeURIComponent(location.hash.slice(1));
      if (/^month-\d{4}-\d{2}$/.test(hash)) targetMonth = hash;
    } catch (e) { return; }
    if (!targetMonth) return;
    const target = document.getElementById(targetMonth);
    if (!target) return;
    for (let el = target; el && el !== document.body; el = el.parentElement) {
      if (el.classList.contains("grp")) el.classList.add("open");
    }
    requestAnimationFrame(() => target.scrollIntoView({ block: "start", behavior: "auto" }));
  }
  function go(href) {
    const veil = $("#pageVeil");
    if (veil) veil.classList.remove("hidden");
    // 立即导航，让浏览器历史记录与点击同步建立；否则转场期间按返回会越过当前页回到首页。
    location.href = href;
  }
  function initTransitions() {
    document.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest("a[href]");
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (!href || href.charAt(0) === "#") return;
      if (/^(https?:|mailto:|tel:)/i.test(href)) return;
      if (!/\.html?(\?|#|$)/i.test(href)) return;
      let dest;
      try { dest = new URL(a.href, location.href); } catch (err) { return; }
      // 同页锚点只改 hash：不走遮罩，否则不会触发 pageshow，veil 会永远盖住页面。
      if (dest.origin === location.origin && dest.pathname === location.pathname && dest.search === location.search && dest.hash) {
        if (dest.hash === location.hash) { e.preventDefault(); openCollectionHash(); }
        return;
      }
      e.preventDefault();
      go(href);
    });
    window.addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      syncSettingsFromStorage();
      const veil = $("#pageVeil");
      if (!veil) return;
      veil.classList.remove("hidden");
      requestAnimationFrame(() => requestAnimationFrame(() => veil.classList.add("hidden")));
    });
    window.addEventListener("hashchange", () => { revealPage(); openCollectionHash(); });
    window.addEventListener("popstate", revealPage);
  }

  /* ---------- 照片时间线：全站照片按 EXIF 拍摄时刻新→旧 ---------- */
  function timeline(data) {
    const list = [];
    for (const a of data.albums) {
      const photos = Array.isArray(a.photos) ? a.photos : [];
      photos.forEach((p) => {
        if (!p || !p.src) return;
        list.push({
          src: p.src, thumb: p.thumb || p.src, full: p.full || p.src, original: p.original || "", live: p.live || null,
          caption: p.caption || "", takenAt: p.takenAt || "",
          date: p.date || a.date || "",
          albumTitle: a.title || "", albumSlug: a.slug || ""
        });
      });
    }
    list.forEach((p, i) => { p._i = i; });
    list.sort((x, y) => captureStamp(y) - captureStamp(x) || x._i - y._i);
    return list;
  }


  /* ---------- 图片加载失败：换一个带 cache-buster 的 URL 退避重试，避免一次网络抖动留下破图 ---------- */
  function initImageRetry() {
    const MAX_TRIES = 4;
    const RETRY_SEL = "#feed img, #photoGrid img, .month-thumbs img, .drawer-month img, .alb-cover, #siteAvatar, .lb-img";
    document.addEventListener("error", (ev) => {
      const img = ev.target;
      if (!(img instanceof HTMLImageElement) || !img.matches(RETRY_SEL)) return;
      const n = Number(img.dataset.retry || 0);
      if (n >= MAX_TRIES) return;
      let base = img.dataset.retryBase;
      if (!base) {
        base = img.currentSrc || img.src;
        img.dataset.retryBase = base;
      }
      let url;
      try { url = new URL(base, location.href); } catch (e) { return; }
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      img.dataset.retry = String(n + 1);
      setTimeout(() => {
        url.searchParams.set("retry", (n + 1) + "-" + Date.now());
        img.src = url.href;
      }, 300 * Math.pow(2, n));
    }, true);
  }

  /* ---------- 首页：封面标题/头像 + 照片时间线（类手机相册满屏平铺） ---------- */
  /* 封面标题：拉丁大字与中文小字分两级字号，中间保留一个普通空格。数据仍走 esc，不信任用户标题里的 HTML。 */
  function titleMarkup(text) {
    const s = String(text == null ? "" : text).trim();
    const i = s.search(/[\u2E80-\u9FFF\uF900-\uFAFF]/);
    if (i > 0) {
      return '<span class="site-title-main">' + esc(s.slice(0, i).trim()) + '</span> ' +
        '<span class="site-title-sub">' + esc(s.slice(i).trim()) + '</span>';
    }
    return esc(s || "Chimven 的相簿");
  }

  function renderHome(data) {
    const t = $("#siteTitle");
    if (t) t.innerHTML = titleMarkup(data.site.title || "Chimven 的相簿");
    document.title = data.site.title || "Chimven 的相簿";
    const av = $("#siteAvatar");
    if (av) {
      const src = data.site.avatar || "";
      av.hidden = !src;
      if (src) { av.src = src; av.alt = (data.site.author || "Chimven") + " 的头像"; }
    }

    const feed = $("#feed");
    if (!feed) return;
    const photos = timeline(data);
    state.homePhotos = photos;
    if (!photos.length) {
      feed.innerHTML = '<p class="album-empty">（还没有照片：编辑 src/photos.json 后运行 node tools/build.mjs）</p>';
      return;
    }
    feed.innerHTML = photos.map((p, gi) =>
      '<button class="cell" data-i="' + gi + '" aria-label="查看照片" title="' + esc(p.date || "") + '"><img src="' + esc(p.thumb || p.src) + '" alt="' + esc(p.caption || "") + '" loading="lazy"></button>'
    ).join("");
    initGridLightbox("#feed", () => state.homePhotos);
  }

  function initGridLightbox(containerSel, listProvider) {
    const box = document.querySelector(containerSel);
    if (!box) return;
    const openAt = (el) => {
      const photos = listProvider();
      if (!photos.length) return;
      const n = Math.min(parseInt(el.dataset.i, 10) || 0, photos.length - 1);
      LB.open(photos, n);
    };
    box.addEventListener("click", (e) => {
      const c = e.target.closest("[data-i]");
      if (!c) return;
      if (SEL.on) togglePick(c); else openAt(c);
    });
    box.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const c = e.target.closest("[data-i]");
      if (!c) return;
      e.preventDefault();
      if (SEL.on) togglePick(c); else openAt(c);
    });
  }


  /* ---------- 首页两态：封面（标题居中+头像） ↔ 照片时间线 ----------
     wheel 向下 / 上滑 → 列表；列表顶部 wheel 向上 / 下滑 → 封面。
     750ms 切换锁；未滚到顶时向上只做 snap-back，不切状态。 ---------- */
  function initCoverSwitch() {
    const sc = $("#pageScroll");
    if (!sc) return;
    const isCover = () => document.body.classList.contains("view-cover");
    /* 选择状态要锁定封面/列表切换：在列表顶部上滚或上滑时，只允许正常滚动，
       不能把标题居中并隐藏照片。退出选择后两块手势处理自动恢复。 */
    const selecting = () => SEL.on || document.body.classList.contains("select-mode");
    let lockUntil = 0, tY = null;
    function toList() {
      if (selecting() || !isCover() || Date.now() < lockUntil) return;
      document.body.classList.remove("snap-back");
      document.body.classList.remove("view-cover");
      document.body.classList.add("view-list");
      lockUntil = Date.now() + 750;
    }
    function toCover() {
      if (selecting() || isCover() || Date.now() < lockUntil) return;
      if (sc.scrollTop > 4) {
        document.body.classList.add("snap-back");
        setTimeout(() => document.body.classList.remove("snap-back"), 300);
        return;
      }
      document.body.classList.remove("view-list");
      document.body.classList.add("view-cover");
      lockUntil = Date.now() + 750;
    }
    sc.addEventListener("wheel", (e) => {
      if (document.documentElement.classList.contains("overlay-open")) return;
      if (selecting()) return;
      if (isCover()) {
        if (e.deltaY > 0) { e.preventDefault(); toList(); }
      } else if (e.deltaY < 0 && sc.scrollTop <= 0) {
        e.preventDefault();
        toCover();
      }
    }, { passive: false });
    sc.addEventListener("touchstart", (e) => {
      tY = null;
      if (selecting() || document.documentElement.classList.contains("overlay-open")) return;
      tY = e.touches[0].clientY;
    }, { passive: true });
    sc.addEventListener("touchend", (e) => {
      if (tY === null || selecting() || document.documentElement.classList.contains("overlay-open")) { tY = null; return; }
      const dy = e.changedTouches[0].clientY - tY;
      tY = null;
      if (isCover()) { if (dy < -40) toList(); }
      else if (sc.scrollTop <= 0 && dy > 40) toCover();
    }, { passive: true });
    sc.addEventListener("touchcancel", () => { tY = null; }, { passive: true });
  }

  /* 位移测量：封面（头像+标题）整组在视口内水平、竖直居中，列表标题对齐第一张照片左缘。
     封面居中与列表贴左是两套位置（字号始终一致），所以测量时用 body.measuring 禁过渡，
     同步切两次状态把 --cover-x / --cover-y 与 --col-shift 分别量准，最后恢复原状态。
     --col-shift 量首格实际 left（格子固定宽度 + justify-content:center 居中）。 */
  function measure() {
    if (document.body.dataset.page !== "home") return;
    const st = $("#siteTitle");
    if (!st) return;
    const body = document.body;
    const vw = window.innerWidth, vh = window.innerHeight;
    const t = st.parentElement;
    const rs = document.documentElement.style;
    const cs = t ? getComputedStyle(t) : null;
    const gutter = t ? (parseFloat(cs.left) || t.offsetLeft) : 0;
    const baseTop = t ? (parseFloat(cs.top) || t.offsetTop) : Math.min(140, Math.max(96, vh * 0.14));
    const hadCover = body.classList.contains("view-cover");
    const hadList = body.classList.contains("view-list");

    body.classList.add("measuring");

    // 封面态：大字标题 + 大头像。translate 不影响组自身的宽高；两位小数避免取整仍有 1px 偏移。
    body.classList.remove("view-list");
    body.classList.add("view-cover");
    const headerRect = (t || st).getBoundingClientRect();
    rs.setProperty("--cover-x", ((vw - headerRect.width) / 2 - gutter).toFixed(2) + "px");
    rs.setProperty("--cover-y", ((vh - headerRect.height) / 2 - baseTop).toFixed(2) + "px");

    // 列表态：小字标题；
    // 固定格宽 + justify-content:center 后内容左缘不再等于 (vw - feedw)/2；
    // 直接量第一张照片的左缘（空网格回退旧公式）。
    body.classList.remove("view-cover");
    body.classList.add("view-list");
    const listRect = (t || st).getBoundingClientRect();
    const firstCell = document.querySelector("#feed .cell");
    // 头像+间距：列表态头像隐形但仍占位，需扣掉才能对齐标题；rect 差值保留亚像素精度。
    const titleOffset = st.getBoundingClientRect().left - listRect.left;
    const colShift = firstCell ? firstCell.getBoundingClientRect().left - gutter - titleOffset : (vw - Math.min(state.feedw, vw)) / 2 - titleOffset;
    rs.setProperty("--col-shift", colShift.toFixed(2) + "px");

    body.classList.remove("view-cover");
    body.classList.remove("view-list");
    if (hadCover) body.classList.add("view-cover");
    if (hadList) body.classList.add("view-list");
    body.classList.remove("measuring");
  }

  /* ---------- 相册页：磨砂顶栏 + 相册头 + 照片瀑布流 ---------- */
  function renderAlbumPage(data) {
    const slug = new URLSearchParams(location.search).get("slug") || "";
    const album = data.albums.find((a) => (a.slug || "") === slug) || null;
    const head = $("#albumHead"), grid = $("#photoGrid");
    const barTitle = $("#barTitle"), barDate = $("#barDate");
    if (!album) {
      if (barTitle) barTitle.textContent = data.site.title || "Chimven 的相簿";
      if (barDate) barDate.textContent = "";
      if (head) head.innerHTML = '<p class="album-empty">没有找到这个相册。</p>';
      if (grid) grid.innerHTML = "";
      return;
    }
    state.albumPhotos = album.photos || [];
    document.title = (album.title || "相册") + " · " + (data.site.title || "Chimven 的相簿");
    if (barTitle) barTitle.textContent = album.title || "";
    if (barDate) barDate.textContent = fmtDate(album.date);
    const n = album.photos ? album.photos.length : 0;
    if (head) head.innerHTML =
      '<p class="row">' + esc(fmtDate(album.date)) + " · " + n + " 张</p>" +
      "<h1>" + esc(album.title || "") + "</h1>" +
      (album.desc ? '<p class="album-desc">' + esc(album.desc) + "</p>" : "");
    if (!grid) return;
    if (!n) {
      grid.innerHTML = '<figure class="ph-card ph-empty skeleton"></figure>'.repeat(3);
      return;
    }
    grid.innerHTML = album.photos.map((p, i) =>
      '<figure class="ph-card" data-i="' + i + '" tabindex="0" role="button" aria-label="查看第 ' + (i + 1) + ' 张">' +
      (p && p.src ? '<img src="' + esc(p.thumb || p.src) + '" alt="' + esc(p.caption || "") + '" loading="lazy">' : "") +
      "</figure>"
    ).join("");
    initGridLightbox("#photoGrid", () => album.photos || []);
  }

  /* ---------- 集合页：年 → 月折叠缩略图 + 专辑目录 + 前往博客卡片 ---------- */
  function renderCollection(data) {
    document.title = "集合 · " + (data.site.title || "Chimven 的相簿");
    const photos = timeline(data);
    state.colPhotos = photos;
    // 抽屉月份缩略图链接用 #month-YYYY-MM 落到本页。只接受这个固定形状，
    // 不把任意 hash 注入选择器；目标的年/月直接以展开态渲染，避免先合上再展开。
    let targetMonth = "";
    try {
      const hash = decodeURIComponent(location.hash.slice(1));
      if (/^month-\d{4}-\d{2}$/.test(hash)) targetMonth = hash;
    } catch (e) { /* 非 URI 片段忽略 */ }
    const head = $("#colHead");
    if (head) head.innerHTML =
      "<h1>集合</h1><p class=\"row\">" + photos.length + " 张照片 · " + data.albums.length + " 个专辑</p>";

    // 年 → 月两级折叠（默认全部折叠；仅抽屉月份缩略图的 #month-… 目标会展开对应年、月）
    const groups = $("#colGroups");
    if (groups) {
      const years = new Map();
      photos.forEach((p, gi) => {
        const key = String(p.date || "").slice(0, 10);
        const y = key.slice(0, 4) || "未标注";
        const mo = key.slice(5, 7) || "00";
        if (!years.has(y)) years.set(y, new Map());
        const ms = years.get(y);
        if (!ms.has(mo)) ms.set(mo, []);
        ms.get(mo).push(gi);
      });
      const yKeys = [...years.keys()].sort((a, b) => b.localeCompare(a));
      groups.innerHTML = yKeys.map((y) => {
        const ms = years.get(y);
        const mKeys = [...ms.keys()].sort((a, b) => b.localeCompare(a));
        const yearOpen = mKeys.some((mo) => "month-" + y + "-" + mo === targetMonth);
        return '<div class="grp col-grp' + (yearOpen ? " open" : "") + '">' +
          '<button class="grp-head" type="button">' + (y === "未标注" ? "未标注" : esc(y) + " 年") + "</button>" +
          '<div class="grp-body"><div class="grp-inner">' +
          mKeys.map((mo) => {
            const idxs = ms.get(mo);
            const targetId = "month-" + y + "-" + mo;
            const monthOpen = targetId === targetMonth;
            return '<div class="grp grp-month' + (monthOpen ? " open" : "") + '" id="' + esc(targetId) + '" data-month="' + esc(y + "-" + mo) + '">' +
              '<button class="grp-head" type="button">' + (mo === "00" ? "未标月份" : parseInt(mo, 10) + " 月") + "</button>" +
              '<div class="grp-body"><div class="grp-inner"><div class="month-thumbs">' +
              idxs.map((gi, mi) => {
                const p = photos[gi];
                return '<button class="cell" data-mi="' + mi + '" data-gi="' + gi + '" aria-label="查看照片"><img src="' + esc(p.thumb || p.src) + '" alt="' + esc(p.caption || "") + '" loading="lazy"></button>';
              }).join("") +
              "</div></div></div></div>";
          }).join("") +
          "</div></div></div>";
      }).join("");
      groups.addEventListener("click", (e) => {
        const h = e.target.closest(".grp-head");
        if (h) h.parentElement.classList.toggle("open");
      });
      groups.querySelectorAll(".month-thumbs").forEach((mt) => {
        const list = [...mt.querySelectorAll("button.cell")].map((b) => photos[parseInt(b.dataset.gi, 10) || 0]);
        mt.addEventListener("click", (e) => {
          const c = e.target.closest("button.cell");
          if (!c) return;
          if (SEL.on) { togglePick(c); return; }
          const cells = [...mt.querySelectorAll("button.cell")];
          LB.open(list, cells.indexOf(c));
        });
      });
      if (targetMonth) {
        openCollectionHash();
      }
    }

    // 专辑目录（展开显示封面 + 名称）
    const alb = $("#colAlbums");
    if (alb) {
      alb.innerHTML = '<div class="grp col-grp open"><button class="grp-head" type="button">专辑目录</button>' +
        '<div class="grp-body"><div class="grp-inner"><div class="alb-rows">' +
        data.albums.map((a) => {
          const cov = a.cover || (a.photos && a.photos[0] && a.photos[0].src) || "";
          const n = a.photos ? a.photos.length : 0;
          const title = a.title || "（未命名相册）";
          const extUrl = a.link && typeof a.link.url === "string" && /^https?:\/\//i.test(a.link.url) ? a.link.url : "";
          const extLabel = (a.link && a.link.label) || "访问博客";
          const ext = extUrl
            ? '<a class="alb-ext" href="' + esc(extUrl) + '" target="_blank" rel="noopener noreferrer" title="' + esc(extUrl.replace(/^https?:\/\//i, "").replace(/\/$/, "")) + '" aria-label="' + esc(extLabel + " · " + title + "（在新标签页打开）") + '"><span class="alb-ext-t">' + esc(extLabel) + "</span>" + ICONS.jump + "</a>"
            : "";
          return '<div class="alb-row">' +
            (cov ? '<img class="alb-cover" src="' + esc(cov) + '" alt="" loading="lazy">' : '<span class="alb-cover"></span>') +
            '<span class="alb-meta"><span class="alb-title-line"><b>' + esc(title) + '</b>' + ext + '</span><span class="alb-date">' + esc(fmtDate(a.date)) + " · " + n + ' 张</span></span>' +
            '<a class="alb-hit" href="album.html?slug=' + encodeURIComponent(a.slug || "") + '" aria-label="打开专辑 · ' + esc(title) + '"></a></div>';
        }).join("") + "</div></div></div></div>";
      alb.addEventListener("click", (e) => {
        const h = e.target.closest(".grp-head");
        if (h) h.parentElement.classList.toggle("open");
      });
    }

    // 前往博客卡片（链接优先取 site.links 里 label 含「博客」的条目）
    const blog = $("#blogCard");
    if (blog) {
      const hit = data.site.links.find((l) => l && l.url && /blog|博客/i.test(l.label || ""));
      blog.href = (hit && hit.url) || BLOG_URL;
    }
  }

  /* ---------- 启动：booting → 双 rAF → booted（淡入），随后 veil 揭开 ---------- */
  async function boot() {
    initImageRetry();
    buildChrome();
    initTransitions();
    loadFeedSettings();
    applyFeedVars();
    syncSettingsUI();
    let data;
    try { data = await loadData(); }
    catch (e) { data = { site: {}, albums: [] }; }
    state.data = data;
    buildDrawer(data);
    const page = document.body.dataset.page;
    if (page === "home") { renderHome(data); initCoverSwitch(); }
    else if (page === "collection") renderCollection(data);
    else if (page === "album") renderAlbumPage(data);
    window.addEventListener("resize", rafThrottle(measure));
    // 标题使用 web 字体（font-display:swap）：字体就绪后字宽会变，需要重新量头像+标题组宽与列偏移。
    if (document.fonts) {
      document.fonts.ready.then(measure);
      document.fonts.addEventListener("loadingdone", measure);
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.body.classList.remove("booting");
      document.body.classList.add("booted");
      measure();
      const veil = $("#pageVeil");
      if (veil) veil.classList.add("hidden");
    }));
  }
  boot();
})();
