/*
 * clip19933027884 导出页浮动播放器
 * 由导出器在页面含音频/视频时注入。纯原生 JS，无任何外部依赖，file:// 直接可用。
 * 功能：
 *  - 每个音频/视频块右下角出现「浮窗」按钮
 *  - 音频：可拖动 / 可最小化的浮动面板，多个音频聚合成播放列表
 *  - 视频：可拖动小窗 + 浏览器原生画中画按钮
 *  - 原内联播放器保留，网页内照常播放
 */
(function () {
  "use strict";

  var audioList = Array.prototype.slice.call(document.querySelectorAll("audio.block.audio"));
  var videoList = Array.prototype.slice.call(document.querySelectorAll("video.block.video"));
  if (!audioList.length && !videoList.length) return;

  var STYLE_ID = "clip-float-player-style";
  if (!document.getElementById(STYLE_ID)) {
    var css = document.createElement("style");
    css.id = STYLE_ID;
    css.textContent = [
      ".clip-float-btn{position:absolute;right:8px;top:8px;z-index:5;border:0;border-radius:6px;background:rgba(15,23,42,.72);color:#fff;font-size:11px;padding:3px 8px;cursor:pointer;opacity:0;transition:opacity .15s}",
      ".audio-wrap,.video-wrap{position:relative}",
      ".audio-wrap:hover .clip-float-btn,.video-wrap:hover .clip-float-btn{opacity:1}",
      "#clip-dock{position:fixed;z-index:99999;right:24px;bottom:24px;width:300px;max-height:70vh;display:flex;flex-direction:column;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.4);overflow:hidden;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif}",
      "#clip-dock.clip-min{width:190px}",
      "#clip-dock-head{display:flex;align-items:center;gap:6px;padding:8px 10px;cursor:move;background:#1e293b;user-select:none;font-size:12px}",
      "#clip-dock-title{flex:1;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      "#clip-dock-head button{border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:13px;padding:2px 5px;border-radius:4px}",
      "#clip-dock-head button:hover{background:#334155;color:#fff}",
      "#clip-dock-body{overflow:auto;padding:8px;display:flex;flex-direction:column;gap:8px}",
      "#clip-dock.clip-min #clip-dock-body{display:none}",
      ".clip-row{display:flex;align-items:center;gap:8px;padding:6px;border-radius:8px;background:#1e293b;font-size:12px;cursor:pointer}",
      ".clip-row:hover{background:#334155}",
      ".clip-row.clip-active{outline:1px solid #3b82f6}",
      ".clip-row .clip-name{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".clip-row .clip-num{color:#64748b;font-variant-numeric:tabular-nums}",
      "#clip-now{border-top:1px solid #334155;padding:8px;background:#0b1220}",
      "#clip-now audio,#clip-now video{width:100%;display:block}",
      ".clip-empty{padding:12px;text-align:center;color:#64748b;font-size:12px}"
    ].join("\n");
    document.head.appendChild(css);
  }

  var dock = null;
  var bodyEl = null;
  var nowEl = null;
  var titleEl = null;
  var currentPlayer = null; // 当前放入 dock 的媒体元素（原件）

  function ensureDock() {
    if (dock) return dock;
    dock = document.createElement("div");
    dock.id = "clip-dock";
    var head = document.createElement("div");
    head.id = "clip-dock-head";
    titleEl = document.createElement("span");
    titleEl.id = "clip-dock-title";
    titleEl.textContent = "♪ 浮动播放器";
    var minBtn = document.createElement("button");
    minBtn.textContent = "—";
    minBtn.title = "最小化 / 展开";
    minBtn.onclick = function (e) {
      e.stopPropagation();
      dock.classList.toggle("clip-min");
      minBtn.textContent = dock.classList.contains("clip-min") ? "▢" : "—";
    };
    var closeBtn = document.createElement("button");
    closeBtn.textContent = "×";
    closeBtn.title = "关闭";
    closeBtn.onclick = function (e) {
      e.stopPropagation();
      restoreAndClose();
    };
    head.appendChild(titleEl);
    head.appendChild(minBtn);
    head.appendChild(closeBtn);
    bodyEl = document.createElement("div");
    bodyEl.id = "clip-dock-body";
    nowEl = document.createElement("div");
    nowEl.id = "clip-now";
    dock.appendChild(head);
    dock.appendChild(bodyEl);
    dock.appendChild(nowEl);
    document.body.appendChild(dock);
    makeDraggable(dock, head);
    return dock;
  }

  function makeDraggable(el, handle) {
    var dragging = false;
    var sx = 0, sy = 0, ox = 0, oy = 0;
    handle.addEventListener("mousedown", function (e) {
      if (e.target.tagName === "BUTTON") return;
      dragging = true;
      var rect = el.getBoundingClientRect();
      ox = rect.left; oy = rect.top;
      sx = e.clientX; sy = e.clientY;
      el.style.right = "auto"; el.style.bottom = "auto";
      el.style.left = ox + "px"; el.style.top = oy + "px";
      e.preventDefault();
    });
    document.addEventListener("mousemove", function (e) {
      if (!dragging) return;
      var nx = ox + (e.clientX - sx);
      var ny = oy + (e.clientY - sy);
      nx = Math.max(0, Math.min(nx, window.innerWidth - el.offsetWidth));
      ny = Math.max(0, Math.min(ny, window.innerHeight - el.offsetHeight));
      el.style.left = nx + "px"; el.style.top = ny + "px";
    });
    document.addEventListener("mouseup", function () { dragging = false; });
  }

  function mediaLabel(el, idx) {
    var src = el.getAttribute("src") || "";
    var name = src.split("/").pop() || (el.tagName === "VIDEO" ? "视频" : "音频");
    if (name.length > 22) name = name.slice(0, 22) + "…";
    return name;
  }

  function renderList() {
    bodyEl.innerHTML = "";
    audioList.forEach(function (el, idx) {
      var row = document.createElement("div");
      row.className = "clip-row" + (currentPlayer === el ? " clip-active" : "");
      row.innerHTML = '<span class="clip-num">' + (idx + 1) + "</span>" +
        '<span class="clip-name">♪ ' + escapeHtml(mediaLabel(el, idx)) + "</span>";
      row.onclick = function () { playInDock(el); };
      bodyEl.appendChild(row);
    });
    videoList.forEach(function (el, idx) {
      var row = document.createElement("div");
      row.className = "clip-row" + (currentPlayer === el ? " clip-active" : "");
      row.innerHTML = '<span class="clip-num">▶</span>' +
        '<span class="clip-name">🎬 ' + escapeHtml(mediaLabel(el, idx)) + "</span>";
      row.onclick = function () { playInDock(el); };
      bodyEl.appendChild(row);
    });
    if (!audioList.length && !videoList.length) {
      bodyEl.innerHTML = '<div class="clip-empty">暂无媒体</div>';
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function playInDock(el) {
    ensureDock();
    // 归还上一个
    if (currentPlayer && currentPlayer !== el) {
      if (currentPlayer._clipHome) {
        currentPlayer._clipHome.appendChild(currentPlayer);
        currentPlayer.pause();
      }
    }
    currentPlayer = el;
    el._clipHome = el._clipHome || el.parentElement;

    // 若浏览器支持画中画，给视频加一个原生 PiP 提示（控件本身已有按钮）
    nowEl.innerHTML = "";
    nowEl.appendChild(el);
    el.controls = true;
    el.style.width = "100%";
    if (el.tagName === "VIDEO") el.style.maxHeight = "40vh";
    titleEl.textContent = (el.tagName === "VIDEO" ? "🎬 " : "♪ ") + mediaLabel(el, 0);
    renderList();
    dock.classList.remove("clip-min");
    try { el.play(); } catch (err) { /* 自动播放可能被拦截，用户点控件即可 */ }
  }

  function restoreAndClose() {
    if (currentPlayer && currentPlayer._clipHome) {
      currentPlayer.pause();
      currentPlayer._clipHome.appendChild(currentPlayer);
    }
    currentPlayer = null;
    if (dock) { dock.remove(); dock = null; }
  }

  // 给每个媒体块加「浮窗」按钮
  audioList.concat(videoList).forEach(function (el) {
    var wrap = el.closest(".audio-wrap") || el.closest(".video-wrap") || el.parentElement;
    if (!wrap || wrap.querySelector(".clip-float-btn")) return;
    if (getComputedStyle(wrap).position === "static") wrap.style.position = "relative";
    var btn = document.createElement("button");
    btn.className = "clip-float-btn";
    btn.textContent = el.tagName === "VIDEO" ? "画中画" : "浮窗";
    btn.title = el.tagName === "VIDEO" ? "在可拖动小窗中播放（可再用原生画中画）" : "在可拖动浮动面板中播放";
    btn.onclick = function (e) { e.stopPropagation(); playInDock(el); };
    wrap.appendChild(btn);
  });
})();
