/* 幻灯片工具编辑层：无框架依赖，配合 reveal.js 6.x（UMD）工作。
 * 支持：6 款动画库可视化特效、plugins 自动加载、Python 保存服务写回。 */
(function () {
  "use strict";

  var data = window.__SLIDES__ || { title: "幻灯片", theme: "black", auto_slide: 0, loop_slides: false, slides: [], fx: {} };
  var slides = data.slides;
  var current = 0;
  var reveal = null;
  var editorMode = true;
  var saveOnline = false;
  var SAVE_PORT = 19933;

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
      var anim = (s.enter_anim || (data.fx && data.fx.enter) || "") ? " ✦" : "";
      return '<div class="slide-item' + (i === current ? " active" : "") + '" data-i="' + i + '">' +
        '<span class="num">' + (i + 1) + "</span>" +
        '<span class="mini">' + icon + "</span>" +
        '<span class="ttl" title="' + esc(s.title) + '">' + esc(s.title) + anim + "</span>" +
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
        syncFromStage();
        renderList(); renderStage(); loadFxIntoPanel();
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
    stage.setAttribute("data-title", s.title);
    $$("[data-field='html']", stage).forEach(function (el) {
      el.addEventListener("input", function () { s.html = el.innerHTML; });
    });
  }

  /* ---------- 动画特效配置 ---------- */
  function ensureFx() {
    if (!data.fx) data.fx = {};
    return data.fx;
  }

  function loadFxIntoPanel() {
    var fx = ensureFx();
    var s = slides[current] || {};
    $("#fxEnter").value = s.enter_anim || fx.enter || "";
    $("#fxHighlight").value = fx.highlight || "";
    $("#fxTyped").value = fx.typed || "";
    $("#fxParticles").checked = !!fx.particles;
    $("#fxParticlesDensity").value = String(fx.particlesDensity || 70);
    $("#fxConfetti").checked = !!fx.confetti;
  }

  function collectFx() {
    var fx = ensureFx();
    fx.enter = $("#fxEnter").value;             // 全局默认入场动画
    var s = slides[current];
    if (s) s.enter_anim = $("#fxEnter").value;  // 当前页单独记录
    fx.highlight = $("#fxHighlight").value;
    fx.typed = $("#fxTyped").value;
    fx.particles = $("#fxParticles").checked;
    fx.particlesDensity = +$("#fxParticlesDensity").value || 70;
    fx.confetti = $("#fxConfetti").checked;
    return fx;
  }

  function initFxPanel() {
    loadFxIntoPanel();
    $("#fxEnter").addEventListener("change", collectFx);
    $("#fxHighlight").addEventListener("change", collectFx);
    $("#fxTyped").addEventListener("change", collectFx);
    $("#fxParticles").addEventListener("change", collectFx);
    $("#fxParticlesDensity").addEventListener("change", collectFx);
    $("#fxConfetti").addEventListener("change", collectFx);
    $("#fxEnterAll").addEventListener("click", function () {
      var v = $("#fxEnter").value;
      slides.forEach(function (s) { s.enter_anim = v; });
      ensureFx().enter = v;
      renderList();
      toast(v ? "入场动画已应用到所有页" : "已清除所有页入场动画");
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

  /* ---------- plugins 自动加载 ---------- */
  function loadPlugins() {
    var names = [];
    // 1) manifest.js 登记（离线可靠）
    if (window.__PLUGINS__ && window.__PLUGINS__.length) {
      names = names.concat(window.__PLUGINS__);
    }
    // 2) 面板手动登记的补充
    var ta = $("#pluginsList");
    if (ta && ta.value.trim()) {
      ta.value.split(/\r?\n/).forEach(function (line) { if (line.trim()) names.push(line.trim()); });
    }
    names.forEach(function (f) {
      var css = /\.css$/i.test(f);
      var js = /\.js$/i.test(f);
      if (!css && !js) return;
      var key = "plugins/" + f;
      if ($( '[data-plugin="' + f + '"]' )) return;
      var el = css ? document.createElement("link") : document.createElement("script");
      if (css) { el.rel = "stylesheet"; el.href = key; }
      else { el.src = key; }
      el.setAttribute("data-plugin", f);
      document.head.appendChild(el);
    });
  }

  /* ---------- 动画应用（播放态） ---------- */
  function retriggerAnim(el, name) {
    if (!el) return;
    // 清掉自身旧的 animate__* 类
    el.className.split(/\s+/).forEach(function (x) {
      if (x.indexOf("animate__") === 0) el.classList.remove(x);
    });
    if (name) {
      void el.offsetWidth; // 强制重排以重新触发 CSS 动画
      el.classList.add("animate__animated", "animate__" + name);
    }
  }

  function applyFxOnSlide(section, slideIndex) {
    var s = slides[slideIndex];
    if (!s) return;
    var fx = ensureFx();
    var root = $(".slide-preview", section);
    var anim = s.enter_anim || fx.enter || "";

    // 入场动画：animate.css（重新挂载以重播）
    if (anim && root) {
      root.setAttribute("data-anim", anim);
      retriggerAnim(root, anim);
    }

    // 逐段浮现：优先 GSAP，退化 anime.js
    var frags = $$(".frag", section);
    var mode = fx.highlight;
    if (mode && frags.length && window.gsap) {
      var from = { opacity: 0 };
      if (mode === "rise") from.y = 30;
      if (mode === "zoom") from.scale = 0.85;
      try {
        window.gsap.fromTo(frags, from, { opacity: 1, y: 0, scale: 1, duration: .6, stagger: .18, ease: "power2.out", overwrite: true });
      } catch (e) {}
    } else if (mode && frags.length && window.anime) {
      try {
        var cfg = { targets: frags, opacity: [0, 1], duration: 600, delay: window.anime.stagger(120) };
        if (mode === "rise") cfg.translateY = [30, 0];
        if (mode === "zoom") cfg.scale = [.85, 1];
        window.anime(cfg);
      } catch (e) {}
    }

    // 标题打字机：Typed.js
    if (fx.typed && !$("[data-typed-done]", section)) {
      var titleEl = $("h1,h2,h3", section);
      if (titleEl && window.Typed) {
        var text = titleEl.textContent;
        titleEl.textContent = "";
        var speeds = { fast: 25, normal: 55, slow: 100 };
        try {
          new window.Typed(titleEl, { strings: [text], typeSpeed: speeds[fx.typed] || 55, showCursor: false });
          titleEl.setAttribute("data-typed-done", "1");
        } catch (e) {}
      }
    }

    // 末页撒花：confetti
    if (fx.confetti && slideIndex === slides.length - 1 && window.confetti) {
      try {
        window.confetti({ particleCount: 120, spread: 80, origin: { y: .7 }, zIndex: 400 });
      } catch (e) {}
    }
  }

  function setupParticles() {
    var fx = ensureFx();
    var box = $("#particles-js");
    if (!box) return;
    box.innerHTML = ""; // 退出播放时清理，重进时重建
    if (fx.particles && window.particlesJS) {
      try {
        window.particlesJS("particles-js", {
          particles: {
            number: { value: fx.particlesDensity || 70, density: { enable: true, value_area: 800 } },
            color: { value: "#ffffff" },
            shape: { type: "circle" },
            opacity: { value: .4, random: true },
            size: { value: 3, random: true },
            line_linked: { enable: true, distance: 150, color: "#ffffff", opacity: .18, width: 1 },
            move: { enable: true, speed: 1.6, direction: "none", random: true, out_mode: "out" }
          },
          interactivity: { detect_on: "canvas", events: { onhover: { enable: false }, onclick: { enable: false } } },
          retina_detect: true
        });
      } catch (e) {}
    }
  }

  /* ---------- 播放模式：初始化 reveal.js ---------- */
  function enterPlayer() {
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

    // 构造 reveal 的 section（播放态只读，入场动画类在切页时重新挂载）
    var deck = $("#playerDeck");
    deck.innerHTML = slides.map(function (s) {
      var attrs = s.transition ? ' data-transition="' + esc(s.transition) + '"' : "";
      var notes = s.notes ? "<aside class='notes'>" + esc(s.notes) + "</aside>" : "";
      var anim = s.enter_anim || (data.fx && data.fx.enter) || "";
      var animCls = anim ? " animate__animated animate__" + anim : "";
      var preview = slideHtml(s, false).replace('class="slide-preview"', 'class="slide-preview' + animCls + '" data-anim="' + esc(anim) + '"');
      return "<section" + attrs + ">" + preview + notes + "</section>";
    }).join("");

    setupParticles();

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
      try { RevealLib.on("slidechanged", onSlideChanged); } catch (e) {}
      var idx = (typeof RevealLib.getIndices === "function") ? RevealLib.getIndices().h : 0;
      applyFxOnSlide($("#playerDeck section"), idx);
      try {
        if (cfg.customJs) new Function("Reveal", cfg.customJs)(RevealLib);
      } catch (e) { toast("自定义 JS 执行出错：" + e.message); }
      if (cfg.fullOnStart && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(function () {});
      }
    });
  }

  function onSlideChanged(event) {
    var section = event && event.currentSlide;
    if (!section) return;
    var idx = 0;
    try { var ind = reveal.getIndices(); idx = ind.h; } catch (e) {}
    applyFxOnSlide(section, idx);
  }

  function exitPlayer() {
    if (reveal) {
      try { reveal.off("slidechanged", onSlideChanged); } catch (e) {}
      try { reveal.destroy(); } catch (e) {}
      reveal = null;
    }
    var box = $("#particles-js");
    if (box) box.innerHTML = "";
    document.body.classList.remove("playing");
    editorMode = true;
    renderList(); renderStage(); loadFxIntoPanel();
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
    collectFx();
    data.title = cfg.title;
    data.auto_slide = cfg.autoSlide;
    data.loop_slides = cfg.loop;
    data.customCss = cfg.customCss;
    data.customJs = cfg.customJs;
    data.slides = slides;
    window.__SLIDES__ = data;
  }

  function serializeData() {
    return "window.__SLIDES__ = " + JSON.stringify(data, null, 2) + ";\n";
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || "text/html;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function probeService(cb) {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "http://127.0.0.1:" + SAVE_PORT + "/ping", true);
    xhr.timeout = 1000;
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 4) {
        var ok = false;
        try { ok = !!JSON.parse(xhr.responseText).ok; } catch (e) {}
        cb(ok);
      }
    };
    xhr.onerror = function () { cb(false); };
    xhr.ontimeout = function () { cb(false); };
    xhr.send(null);
  }

  function updateSaveStatus(online) {
    saveOnline = online;
    var el = $("#saveStatus");
    if (!el) return;
    el.className = "save-status " + (online ? "online" : "offline");
    el.textContent = online ? "● 保存服务在线" : "○ 保存服务未启动";
  }

  function postSave(text) {
    var xhr = new XMLHttpRequest();
    xhr.open("POST", "http://127.0.0.1:" + SAVE_PORT + "/save", true);
    xhr.setRequestHeader("Content-Type", "text/plain;charset=utf-8");
    xhr.timeout = 10000;
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 4) {
        var ok = false;
        try { ok = !!JSON.parse(xhr.responseText).ok; } catch (e) {}
        toast(ok ? "✓ 已写回文件夹的 slides-data.js" : "写回失败：" + (xhr.responseText || "未知错误"));
      }
    };
    xhr.onerror = function () { toast("写回失败：保存服务连接中断"); };
    xhr.ontimeout = function () { toast("写回失败：保存服务响应超时"); };
    xhr.send(text);
  }

  function showSaveModal() {
    var m = $("#saveModal");
    if (m) m.classList.add("show");
  }
  function hideSaveModal() {
    var m = $("#saveModal");
    if (m) m.classList.remove("show");
  }

  function saveToFolder() {
    saveLocal();
    probeService(function (online) {
      updateSaveStatus(online);
      if (online) {
        postSave(serializeData());
      } else {
        showSaveModal();
      }
    });
  }

  function packSingleFile() {
    saveLocal();
    toast("打包单文件需要读取本地 reveal 资源，正在尝试…");
    var files = [
      "lib/reveal/reveal.css",
      "lib/reveal/theme/" + data.theme + ".css",
      "lib/reveal/reveal.js",
      "lib/anim/animate.min.css"
    ];
    var contents = files.map(function (f) { return readLocal(f); });
    if (contents.some(function (c) { return c == null; })) {
      toast("打包失败：浏览器阻止读取本地文件。请用文件夹形式保存，或用本地服务器打开。");
      return;
    }
    var html = buildStandaloneHtml(contents[0], contents[1], contents[2], contents[3]);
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

  function buildStandaloneHtml(revealCss, themeCss, revealJs, animateCss) {
    var fx = ensureFx();
    var sections = slides.map(function (s) {
      var attrs = s.transition ? ' data-transition="' + esc(s.transition) + '"' : "";
      var anim = s.enter_anim || fx.enter || "";
      var animCls = anim ? " animate__animated animate__" + anim : "";
      var preview = slideHtml(s, false).replace('class="slide-preview"', 'class="slide-preview' + animCls + '"');
      return "<section" + attrs + ">" + preview + "</section>";
    }).join("");
    var js = "window.__STANDALONE__=true;window.__SLIDES__=" + JSON.stringify(data) + ";\n" +
      revealJs + "\n" +
      "new Reveal({transition:'" + (data.transition || "slide") + "',autoSlide:" + (data.auto_slide || 0) +
      ",loop:" + (data.loop_slides ? "true" : "false") + ",controls:true,progress:true,slideNumber:true}).initialize();" +
      "\n(function(){var f=window.__SLIDES__.fx||{};if(f.enter){document.querySelectorAll('.slide-preview').forEach(function(e){e.classList.add('animate__animated','animate__'+f.enter);});}})();";
    return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      "<title>" + esc(data.title) + "</title><style>" + (animateCss || "") + "\n" + revealCss + "\n" + themeCss + "\n" +
      "</style></head><body><div class='reveal'><div class='slides'>" + sections +
      "</div></div><script>" + js + "</script></body></html>";
  }

  /* ---------- 初始化 ---------- */
  function init() {
    $("#setTitle").value = data.title || "";
    $("#setInterval").value = String((data.auto_slide || 4000) / 1000);
    $("#setLoop").checked = !!data.loop_slides;
    $("#customCss").value = data.customCss || "";
    $("#customJs").value = data.customJs || "";
    $("#pluginsList").value = (window.__PLUGINS__ || []).join("\n");
    applyTheme(data.theme || "black");

    $("#themeSelect").value = data.theme || "black";
    $("#themeSelect").addEventListener("change", function (e) {
      applyTheme(e.target.value);
      toast("主题已切换；进入播放模式生效");
    });
    $("#setTransition").addEventListener("change", function () {
      toast("转场已设置；进入播放模式生效");
    });

    initFxPanel();
    loadPlugins();

    $("#btnPlay").addEventListener("click", enterPlayer);
    $("#exitPlayer").addEventListener("click", exitPlayer);
    $("#btnSave").addEventListener("click", saveToFolder);
    $("#btnPack").addEventListener("click", packSingleFile);
    $("#saveStatus").addEventListener("click", showSaveModal);
    $("#modalClose").addEventListener("click", hideSaveModal);
    $("#modalDownload").addEventListener("click", function () {
      download("slides-data.js", serializeData(), "text/javascript;charset=utf-8");
      hideSaveModal();
    });
    $("#saveModal").addEventListener("click", function (e) {
      if (e.target === $("#saveModal")) hideSaveModal();
    });
    $("#btnAddText").addEventListener("click", function () {
      slides.push({ id: Date.now(), title: "新的一页", html: "<h2>新的一页</h2><p>点击这里编辑…</p>",
        image: null, image_behind: false, kind: "text", free: null, transition: "", notes: "", enter_anim: "" });
      current = slides.length - 1; renderList(); renderStage(); loadFxIntoPanel();
    });

    document.addEventListener("keydown", function (e) {
      if (!editorMode && e.key === "Escape") { exitPlayer(); }
      if (editorMode && (e.key === "F5" || (e.ctrlKey && e.key === "Enter"))) { e.preventDefault(); enterPlayer(); }
    });

    renderList();
    renderStage();
    probeService(updateSaveStatus); // 启动时探测一次保存服务
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else { init(); }
})();
