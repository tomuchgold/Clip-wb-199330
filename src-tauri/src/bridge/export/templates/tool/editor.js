/* 幻灯片工具编辑层：无外部依赖，配合 reveal.js 6.x（ESM）工作。 */
(function () {
  "use strict";

  var data = window.__SLIDES__ || { title: "幻灯片", theme: "black", auto_slide: 0, loop_slides: false, slides: [] };
  var slides = data.slides;
  var current = 0;
  var reveal = null;
  var editorMode = true;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
  }); };

  var toastTimer = null;
  function toast(msg) {
    var t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }

  /* ---------- 幻灯片列表 ---------- */
  function renderList() {
    var box = $("#slideList .items");
    box.innerHTML = slides.map(function (s, i) {
      var icon = s.image ? "🖼" : "📝";
      return '<div class="slide-item' + (i === current ? " active" : "") + '" data-i="' + i + '">' +
        '<span class="num">' + (i + 1) + "</span>" +
        '<span class="mini">' + icon + "</span>" +
        '<span class="ttl" title="' + esc(s.title) + '">' + esc(s.title) + "</span>" +
        '<span class="mv" data-act="up" title="上移">↑</span>' +
        '<span class="mv" data-act="down" title="下移">↓</span>' +
        '<span class="del" data-act="del" title="删除">✕</span>' +
        "</div>";
    }).join("");
    $$(".slide-item", box).forEach(function (el) {
      el.addEventListener("click", function (e) {
        var i = +el.getAttribute("data-i");
        var act = e.target.getAttribute("data-act");
        if (act === "del") { delSlide(i); return; }
        if (act === "up") { moveSlide(i, -1); return; }
        if (act === "down") { moveSlide(i, 1); return; }
        current = i;
        renderList();
        renderStage();
      });
    });
  }

  function delSlide(i) {
    if (slides.length <= 1) { toast("至少保留一张幻灯片"); return; }
    slides.splice(i, 1);
    if (current >= slides.length) current = slides.length - 1;
    renderList(); renderStage();
  }

  function moveSlide(i, dir) {
    var j = i + dir;
    if (j < 0 || j >= slides.length) return;
    var tmp = slides[i]; slides[i] = slides[j]; slides[j] = tmp;
    current = j;
    renderList(); renderStage();
  }

  /* ---------- 幻灯片内容渲染（编辑态可改，播放态只读） ---------- */
  function slideHtml(s, editable) {
    var inner = "";
    if (s.image) {
      var imgStyle = s.free && s.free.w > 0
        ? "position:absolute;left:" + s.free.x + "px;top:" + s.free.y + "px;width:" + s.free.w + "px;z-index:" + (s.free.z + 10) + ";opacity:" + (s.image_behind ? .82 : 1) + ";"
        : "display:block;margin:0 auto;max-width:72%;max-height:60%;";
      inner += '<img src="' + s.image + '" style="' + imgStyle + '" />';
    }
    if (s.html) {
      var ce = editable ? ' contenteditable="true" data-field="html"' : "";
      inner += '<div class="frag"' + ce + ">" + s.html + "</div>";
    }
    return '<div class="slide-preview" style="position:relative;width:100%;height:100%;padding:40px;overflow:hidden">' + inner + "</div>";
  }

  function renderStage() {
    var stage = $("#stage");
    var s = slides[current];
    if (!s) { stage.innerHTML = ""; return; }
    stage.innerHTML = slideHtml(s, true);
    // 标题可编辑（用一个浮层输入）
    stage.setAttribute("data-title", s.title);
    // 监听正文编辑，回写数据
    $$("[data-field='html']", stage).forEach(function (el) {
      el.addEventListener("input", function () { s.html = el.innerHTML; });
    });
  }

  /* ---------- 主题 / 转场 / 播放设置 ---------- */
  function applyTheme(themeName) {
    data.theme = themeName;
    var link = $("#themeLink");
    link.href = "lib/reveal/theme/" + themeName + ".css";
  }

  function currentSettings() {
    return {
      title: $("#setTitle").value,
      theme: data.theme,
      transition: $("#setTransition").value,
      autoSlide: +$("#setInterval").value * 1000 || 0,
      loop: $("#setLoop").checked,
      fullOnStart: $("#setFull").checked,
      customCss: $("#customCss").value,
      customJs: $("#customJs").value
    };
  }

  /* ---------- 播放模式：初始化 reveal.js ---------- */
  function enterPlayer() {
    // 先把编辑态正文的修改同步回数据
    syncFromStage();
    saveLocal();
    document.body.classList.add("playing");
    editorMode = false;
    var cfg = currentSettings();

    // 自定义 CSS 注入
    var styleEl = $("#customStyle") || document.createElement("style");
    styleEl.id = "customStyle";
    styleEl.textContent = cfg.customCss || "";
    document.head.appendChild(styleEl);

    // 构造 reveal 的 section
    var deck = $("#playerDeck");
    deck.innerHTML = slides.map(function (s) {
      var attrs = s.transition ? ' data-transition="' + esc(s.transition) + '"' : "";
      var notes = s.notes ? "<aside class='notes'>" + esc(s.notes) + "</aside>" : "";
      return "<section" + attrs + ">" + slideHtml(s, false) + notes + "</section>";
    }).join("");

    // reveal.js 以 UMD 方式加载，全局 window.Reveal
    var RevealLib = window.Reveal;
    if (!RevealLib || typeof RevealLib.initialize !== "function") {
      toast("reveal.js 未能加载，请检查 lib/reveal 目录");
      return;
    }
    var plugins = [];
    if (window.RevealNotes) plugins.push(window.RevealNotes);
    RevealLib.initialize({
      transition: cfg.transition || "slide",
      autoSlide: cfg.autoSlide,
      loop: cfg.loop,
      controls: true,
      progress: true,
      slideNumber: true,
      keyboard: true,
      hash: false,
      plugins: plugins
    }).then(function () {
      reveal = RevealLib;
      // 自定义 JS：给使用者最大自由度
      try {
        if (cfg.customJs) new Function("Reveal", cfg.customJs)(RevealLib);
      } catch (e) { toast("自定义 JS 执行出错：" + e.message); }
      if (cfg.fullOnStart && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(function () {});
      }
    });
  }

  function exitPlayer() {
    if (reveal) { try { reveal.destroy(); } catch (e) {} reveal = null; }
    document.body.classList.remove("playing");
    editorMode = true;
    renderList(); renderStage();
  }

  function syncFromStage() {
    var s = slides[current];
    if (!s) return;
    var el = $("#stage [data-field='html']");
    if (el) s.html = el.innerHTML;
    var titleEl = $("#stage [data-field='title']");
    if (titleEl) s.title = titleEl.textContent;
  }

  /* ---------- 保存 ---------- */
  function saveLocal() {
    var cfg = currentSettings();
    data.title = cfg.title;
    data.auto_slide = cfg.autoSlide;
    data.loop_slides = cfg.loop;
    data.customCss = cfg.customCss;
    data.customJs = cfg.customJs;
    data.slides = slides;
    window.__SLIDES__ = data;
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: "text/html;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function packSingleFile() {
    saveLocal();
    toast("打包单文件需要读取本地 reveal 资源，正在尝试…");
    // 通过 XHR 同步读取本地资源并内联（file:// 下 fetch 可能被拦，用 XHR）
    var files = [
      "lib/reveal/reveal.css",
      "lib/reveal/theme/" + data.theme + ".css",
      "lib/reveal/reveal.js"
    ];
    var contents = files.map(function (f) { return readLocal(f); });
    if (contents.some(function (c) { return c == null; })) {
      toast("打包失败：浏览器阻止读取本地文件。请用文件夹形式保存，或用本地服务器打开。");
      return;
    }
    var html = buildStandaloneHtml(contents[0], contents[1], contents[2]);
    download((data.title || "幻灯片") + ".html", html);
  }

  function readLocal(path) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", path, false);
      xhr.send(null);
      return xhr.status === 0 || xhr.status === 200 ? xhr.responseText : null;
    } catch (e) { return null; }
  }

  function buildStandaloneHtml(revealCss, themeCss, revealJs) {
    var sections = slides.map(function (s) {
      var attrs = s.transition ? ' data-transition="' + esc(s.transition) + '"' : "";
      return "<section" + attrs + ">" + slideHtml(s, false) + "</section>";
    }).join("");
    var js = "window.__STANDALONE__=true;window.__SLIDES__=" + JSON.stringify(data) + ";\n" +
      revealJs + "\n" +
      "new Reveal({transition:'" + (data.transition || "slide") + "',autoSlide:" + (data.auto_slide || 0) +
      ",loop:" + (data.loop_slides ? "true" : "false") + ",controls:true,progress:true,slideNumber:true}).initialize();";
    return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      "<title>" + esc(data.title) + "</title><style>" + revealCss + "\n" + themeCss + "\n" +
      "</style></head><body><div class='reveal'><div class='slides'>" + sections +
      "</div></div><script>" + js + "</script></body></html>";
  }

  function saveToFolder() {
    saveLocal();
    // 编辑模式下数据都在内存；localStorage 作为「保存回文件夹」的落地替代：
    // 真正的文件夹写回由主程序负责，此处把最新数据导出成 slides-data.js 供下载替换。
    var js = "window.__SLIDES__ = " + JSON.stringify(data, null, 2) + ";\n";
    var blob = new Blob([js], { type: "text/javascript;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "slides-data.js";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast("已导出 slides-data.js，替换文件夹里的同名文件即可保存编辑");
  }

  /* ---------- 初始化 ---------- */
  function init() {
    // 填充设置面板
    $("#setTitle").value = data.title || "";
    $("#setInterval").value = String((data.auto_slide || 4000) / 1000);
    $("#setLoop").checked = !!data.loop_slides;
    $("#customCss").value = data.customCss || "";
    $("#customJs").value = data.customJs || "";
    applyTheme(data.theme || "black");

    $("#themeSelect").value = data.theme || "black";
    $("#themeSelect").addEventListener("change", function (e) {
      applyTheme(e.target.value);
      toast("主题已切换；进入播放模式生效");
    });
    $("#setTransition").addEventListener("change", function () {
      toast("转场已设置；进入播放模式生效");
    });

    $("#btnPlay").addEventListener("click", enterPlayer);
    $("#exitPlayer").addEventListener("click", exitPlayer);
    $("#btnSave").addEventListener("click", saveToFolder);
    $("#btnPack").addEventListener("click", packSingleFile);
    $("#btnAddText").addEventListener("click", function () {
      slides.push({ id: Date.now(), title: "新的一页", html: "<h2>新的一页</h2><p>点击这里编辑…</p>",
        image: null, image_behind: false, kind: "text", free: null, transition: "" });
      current = slides.length - 1; renderList(); renderStage();
    });

    document.addEventListener("keydown", function (e) {
      if (!editorMode && e.key === "Escape") { exitPlayer(); }
      if (editorMode && (e.key === "F5" || (e.ctrlKey && e.key === "Enter"))) { e.preventDefault(); enterPlayer(); }
    });

    renderList();
    renderStage();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else { init(); }
})();
