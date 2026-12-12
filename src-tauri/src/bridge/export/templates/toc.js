/*
 * clip19933027884 导出页浮动目录（TOC）
 * 由导出器在页面含 Markdown 标题时注入。纯原生 JS，无任何外部依赖，file:// 直接可用。
 * 功能：
 *  - 依据正文里带 id="clip-sec-N" 的 <h2>/<h3> 自动生成目录
 *  - 右上角浮动面板，可拖动、可最小化/展开
 *  - 点击目录平滑滚动到对应标题，滚动时高亮当前章节
 *  - 最小化状态记忆到 localStorage，下次打开保持一致
 *  - 打印时自动隐藏
 */
(function () {
  "use strict";

  var heads = Array.prototype.slice.call(
    document.querySelectorAll('h2[id^="clip-sec-"], h3[id^="clip-sec-"]')
  );
  if (!heads.length) return;

  var PANEL_ID = "clip-toc";
  var STYLE_ID = "clip-toc-style";
  var MIN_KEY = "clip-toc-minimized";

  if (!document.getElementById(STYLE_ID)) {
    var css = document.createElement("style");
    css.id = STYLE_ID;
    css.textContent = [
      "#" + PANEL_ID + "{position:fixed;z-index:90000;top:24px;right:24px;width:228px;max-height:72vh;display:flex;flex-direction:column;background:rgba(255,255,255,.97);color:#0f172a;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 12px 36px rgba(15,23,42,.18);overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;backdrop-filter:blur(6px)}",
      "#" + PANEL_ID + ".clip-min{width:132px}",
      "#" + PANEL_ID + "-head{display:flex;align-items:center;gap:6px;padding:9px 11px;cursor:move;background:#0f172a;color:#f8fafc;user-select:none;font-size:12px;font-weight:600;letter-spacing:.5px}",
      "#" + PANEL_ID + "-head .clip-toc-title{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      "#" + PANEL_ID + "-head button{border:0;background:transparent;color:#cbd5e1;cursor:pointer;font-size:14px;line-height:1;padding:2px 5px;border-radius:4px}",
      "#" + PANEL_ID + "-head button:hover{background:#1e293b;color:#fff}",
      "#" + PANEL_ID + "-body{overflow:auto;padding:6px;scrollbar-width:thin}",
      "#" + PANEL_ID + ".clip-min #" + PANEL_ID + "-body{display:none}",
      "#" + PANEL_ID + " a{display:block;padding:6px 9px;border-radius:6px;color:#334155;text-decoration:none;font-size:12.5px;line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background .12s,color .12s}",
      "#" + PANEL_ID + " a.lv3{padding-left:20px;font-size:12px;color:#64748b}",
      "#" + PANEL_ID + " a:hover{background:#f1f5f9;color:#0f172a}",
      "#" + PANEL_ID + " a.active{background:#e0e7ff;color:#3730a3;font-weight:600}",
      "@media (max-width:640px){#" + PANEL_ID + "{top:auto;bottom:16px;right:16px;width:180px}}",
      "@media print{#" + PANEL_ID + "{display:none!important}}"
    ].join("\n");
    document.head.appendChild(css);
  }

  var panel = document.getElementById(PANEL_ID);
  if (!panel) {
    panel = document.createElement("nav");
    panel.id = PANEL_ID;
    panel.setAttribute("aria-label", "页面目录");
    var head = document.createElement("div");
    head.id = PANEL_ID + "-head";
    var title = document.createElement("span");
    title.className = "clip-toc-title";
    title.textContent = "目录";
    var minBtn = document.createElement("button");
    minBtn.type = "button";
    minBtn.title = "最小化 / 展开";
    minBtn.setAttribute("aria-label", "最小化或展开目录");
    minBtn.textContent = "—";
    head.appendChild(title);
    head.appendChild(minBtn);
    var body = document.createElement("div");
    body.id = PANEL_ID + "-body";
    panel.appendChild(head);
    panel.appendChild(body);
    document.body.appendChild(panel);

    heads.forEach(function (h) {
      var a = document.createElement("a");
      a.href = "#" + h.id;
      a.textContent = (h.textContent || "").trim() || "（无标题）";
      if (h.tagName === "H3") a.className = "lv3";
      a.addEventListener("click", function (e) {
        e.preventDefault();
        try {
          h.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (err) {
          window.location.hash = h.id;
        }
        history.replaceState(null, "", "#" + h.id);
        setActive(a);
      });
      body.appendChild(a);
    });

    var links = Array.prototype.slice.call(body.querySelectorAll("a"));
    function setActive(active) {
      links.forEach(function (l) {
        if (l === active) l.classList.add("active");
        else l.classList.remove("active");
      });
    }

    // 滚动高亮：取最后一个顶部已越过视口上方 120px 的标题
    var ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(function () {
        var line = 130;
        var activeIdx = -1;
        for (var i = 0; i < heads.length; i++) {
          if (heads[i].getBoundingClientRect().top <= line) activeIdx = i;
          else break;
        }
        if (activeIdx < 0) setActive(null);
        else setActive(links[activeIdx]);
        ticking = false;
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    // 最小化切换 + 记忆
    function applyMin(min) {
      if (min) panel.classList.add("clip-min");
      else panel.classList.remove("clip-min");
      minBtn.textContent = min ? "▢" : "—";
      title.textContent = min ? "目录" : "目录";
    }
    var savedMin = false;
    try { savedMin = window.localStorage.getItem(MIN_KEY) === "1"; } catch (err) {}
    applyMin(savedMin);
    minBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      var min = !panel.classList.contains("clip-min");
      applyMin(min);
      try { window.localStorage.setItem(MIN_KEY, min ? "1" : "0"); } catch (err) {}
    });

    // 拖动（按住标题栏）
    var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    head.addEventListener("mousedown", function (e) {
      if (e.target.tagName === "BUTTON") return;
      dragging = true;
      var r = panel.getBoundingClientRect();
      ox = r.left; oy = r.top; sx = e.clientX; sy = e.clientY;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      panel.style.left = ox + "px";
      panel.style.top = oy + "px";
      e.preventDefault();
    });
    document.addEventListener("mousemove", function (e) {
      if (!dragging) return;
      var nx = ox + (e.clientX - sx);
      var ny = oy + (e.clientY - sy);
      nx = Math.max(0, Math.min(nx, window.innerWidth - panel.offsetWidth));
      ny = Math.max(0, Math.min(ny, window.innerHeight - panel.offsetHeight));
      panel.style.left = nx + "px";
      panel.style.top = ny + "px";
    });
    document.addEventListener("mouseup", function () { dragging = false; });
  }
})();
