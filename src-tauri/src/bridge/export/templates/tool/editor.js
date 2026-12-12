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

  // 单文件导出也要用到的装饰/动画样式；inline style 负责图形本身，这里只负责文字拆分。
  var FX_DECO_CSS = [
    ".fx-line,.fx-char{display:inline-block;will-change:transform,opacity,filter}",
    ".fx-char{white-space:pre}",
    ".fx-anim{opacity:0}",
    ".fx-anim.run{animation-duration:.6s;animation-fill-mode:both;animation-timing-function:cubic-bezier(.2,.8,.2,1)}",
    ".fx-anim.fade.run{animation-name:fxFade}",
    ".fx-anim.rise.run{animation-name:fxRise}",
    ".fx-anim.zoom.run{animation-name:fxZoom}",
    ".fx-anim.pop.run{animation-name:fxPop}",
    ".fx-anim.blur.run{animation-name:fxBlur}",
    "@keyframes fxFade{from{opacity:0}to{opacity:1}}",
    "@keyframes fxRise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}",
    "@keyframes fxZoom{from{opacity:0;transform:scale(.86)}to{opacity:1;transform:none}}",
    "@keyframes fxPop{from{opacity:0;transform:scale(.55) rotate(-4deg)}to{opacity:1;transform:none}}",
    "@keyframes fxBlur{from{opacity:0;filter:blur(8px)}to{opacity:1;filter:blur(0)}}"
  ].join("\n");

  // 打包单文件时注入的轻量播放逻辑：不依赖 GSAP，也能按段/行/字播放动画。
  var STANDALONE_FX_JS = [
    "(function(){var d=window.__SLIDES__,fx=d.fx||{};",
    "function chars(f){var old=f.querySelectorAll('.fx-char');if(old.length)return old;var w=document.createTreeWalker(f,NodeFilter.SHOW_TEXT,null),ns=[];while(w.nextNode())ns.push(w.currentNode);ns.forEach(function(n){var t=n.nodeValue||'';if(!t||!t.trim())return;var b=document.createDocumentFragment();for(var i=0;i<t.length;i++){var c=t.charAt(i);if(/\\s/.test(c)){b.appendChild(document.createTextNode(' '));}else{var s=document.createElement('span');s.className='fx-char';s.textContent=c;b.appendChild(s);}}n.parentNode.replaceChild(b,n);});return f.querySelectorAll('.fx-char');}",
    "function lines(f){var old=f.querySelectorAll('.fx-line');if(old.length)return old;var bs=f.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,blockquote');if(!bs.length)bs=[f];Array.prototype.forEach.call(bs,function(b){var h=b.innerHTML||'';if(!h)return;b.innerHTML=h.split(/<br\\s*\\/?>/i).map(function(p){return '<span class=\"fx-line\">'+p+'</span>';}).join('<br>');});return f.querySelectorAll('.fx-line');}",
    "function runOne(sec){var a=sec.getAttribute('data-flat');if(a==null)return;var s=d.slides[+a];if(!s)return;var scope=s.text_scope||fx.textScope||'para',mode=fx.highlight||'';var fs=sec.querySelectorAll('.frag'),ts=[];if(scope==='para'){ts=Array.prototype.slice.call(fs);}else{Array.prototype.forEach.call(fs,function(f){var x=scope==='char'?chars(f):lines(f);ts=ts.concat(Array.prototype.slice.call(x));});}if(!ts.length||!mode)return;ts.forEach(function(el,i){el.classList.remove('fade','rise','zoom','pop','blur','run');void el.offsetWidth;el.classList.add('fx-anim',mode);el.style.animationDelay=(i*(scope==='char'?35:90))+'ms';el.classList.add('run');});}",
    "function run(sec){if(!sec)return;if(sec.hasAttribute&&sec.hasAttribute('data-flat'))runOne(sec);var sub=sec.querySelectorAll?sec.querySelectorAll('[data-flat]'):[];Array.prototype.forEach.call(sub,runOne);}",
    "function start(){run(document.querySelector('.reveal .slides section.present')||document.querySelector('.reveal .slides section'));}",
    "if(window.Reveal){Reveal.on('ready',start);Reveal.on('slidechanged',function(e){run(e.currentSlide);});setTimeout(start,300);}",
    "})();"
  ].join("\n");

  var EMOJIS = ["😀", "😂", "🥰", "😎", "🤔", "😭", "👍", "👏", "🙏", "💪", "❤️", "🔥", "✨", "⭐", "🎉", "🚀", "💡", "✅", "⚠️", "📌", "🎯", "🌈", "☀️", "🌙", "🍀", "🌸", "🐱", "🐶"];
  // 用纯文本 + inline style，避免 contenteditable 对 SVG 的清洗导致图形丢失
  var SHAPES = {
    star: '<span style="display:inline-block;color:#fbbf24;font-size:1.8em;line-height:1;text-shadow:0 0 12px #fbbf2477;vertical-align:middle">★</span>',
    arrow: '<span style="display:inline-block;color:#38bdf8;font-size:1.7em;line-height:1;vertical-align:middle">➜</span>',
    circle: '<span style="display:inline-block;width:.75em;height:.75em;border-radius:50%;background:#38bdf8;box-shadow:0 0 0 .18em #0ea5e933;vertical-align:middle"></span>',
    badge: '<span style="display:inline-block;padding:3px 12px;border-radius:999px;background:#38bdf8;color:#04121b;font-weight:700;font-size:.8em;vertical-align:middle">重点</span>',
    line: '<span style="display:block;width:64%;height:3px;margin:14px 0;background:linear-gradient(90deg,#38bdf8,#a78bfa,transparent);border-radius:3px"></span>'
  };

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

  /* ---------- 分组（垂直堆叠）辅助 ----------
   * slides 仍是扁平数组，group_id 相同的连续元素属于同一组（一个源块切出的子页）。
   * 老数据没有 group_id：把每个元素的 group_id 补成唯一值（视为独立单页组）。
   */
  var nextGroupId = 1;
  function normalizeGroups() {
    var used = {};
    slides.forEach(function (s) {
      if (s.group_id == null) s.group_id = nextGroupId++;
      used[s.group_id] = true;
    });
  }
  function groupOf(index) {
    var gid = slides[index].group_id;
    return slides.map(function (s, i) { return s.group_id === gid ? i : -1; })
      .filter(function (i) { return i >= 0; });
  }
  function groupIndices() {
    // 按首次出现顺序返回每组的索引数组
    var seen = {}, groups = [];
    slides.forEach(function (s, i) {
      if (!seen[s.group_id]) { seen[s.group_id] = true; groups.push(groupOf(i)); }
    });
    return groups;
  }
  var collapsed = {}; // group_id -> 是否折叠
  var lastCaretRange = null; // 装饰插入时记住上一次编辑光标

  /* ---------- 幻灯片列表（按组，支持折叠子页） ---------- */
  function renderList() {
    var box = $("#slideList .items");
    var groups = groupIndices();
    var html = [];
    groups.forEach(function (idx) {
      var g = slides[idx[0]];
      var gid = g.group_id;
      var isCollapsed = !!collapsed[gid];
      var hasSub = idx.length > 1;
      var icon = g.image ? "🖼" : "📝";
      var anim = (g.enter_anim || (data.fx && data.fx.enter) || "") ? " ✦" : "";
      // 组头
      html.push('<div class="slide-item group-head' + (idx.indexOf(current) >= 0 ? " active" : "") +
        '" data-gid="' + gid + '">' +
        '<span class="num">' + (idx[0] + 1) + "</span>" +
        (hasSub ? '<span class="fold" data-act="fold">' + (isCollapsed ? "▸" : "▾") + "</span>" : '<span class="fold-sp"></span>') +
        '<span class="mini">' + icon + "</span>" +
        '<span class="ttl" title="' + esc(g.title) + '">' + esc(g.title) + anim +
        (hasSub ? ' <span class="badge">' + idx.length + '页</span>' : "") + "</span>" +
        '<span class="mv" data-act="up" title="整组上移">↑</span>' +
        '<span class="mv" data-act="down" title="整组下移">↓</span>' +
        '<span class="del" data-act="del" title="删除整组">✕</span>' +
        "</div>");
      // 展开时显示子页
      if (hasSub && !isCollapsed) {
        idx.forEach(function (i, si) {
          var sub = slides[i];
          html.push('<div class="slide-item sub-item' + (i === current ? " active" : "") +
            '" data-i="' + i + '" style="padding-left:26px">' +
            '<span class="num">' + (si + 1) + "." + (i + 1) + "</span>" +
            '<span class="ttl" title="' + esc(sub.title) + '">' + esc(sub.title) + "</span>" +
            '<span class="mv" data-act="merge" title="与上一子页合并">⊕</span>' +
            '<span class="del" data-act="delsub" title="删除该子页">✕</span>' +
            "</div>");
        });
        html.push('<div class="slide-item add-sub" data-gid="' + gid + '" title="在此组末尾加一页">' +
          '<span class="num">＋</span><span class="ttl">加子页</span></div>');
      }
    });
    box.innerHTML = html.join("");

    $$(".slide-item", box).forEach(function (el) {
      el.addEventListener("click", function (e) {
        var act = e.target.getAttribute("data-act");
        var gidRaw = el.getAttribute("data-gid");
        // data-* 属性一律是字符串；必须转回数字才能和 slides[].group_id 严格比较
        var gid = gidRaw != null && gidRaw !== "" ? Number(gidRaw) : null;
        var i = el.getAttribute("data-i") != null ? +el.getAttribute("data-i") : -1;
        if (act === "fold") { collapsed[gid] = !collapsed[gid]; renderList(); return; }
        if (act === "up") { moveGroup(gid, -1); return; }
        if (act === "down") { moveGroup(gid, 1); return; }
        if (act === "del") { delGroup(gid); return; }
        if (act === "delsub") { delSub(i); return; }
        if (act === "merge") { mergeWithPrev(i); return; }
        if (el.classList.contains("add-sub")) { addSub(gid); return; }
        // 点组头：跳到该组第一个子页
        if (i < 0) {
          var targetGroup = groupIndices().filter(function (g) {
            return slides[g[0]].group_id === gid;
          })[0];
          if (!targetGroup) return;
          i = targetGroup[0];
        }
        syncFromStage();
        current = i;
        collapsed[gid] = false;
        renderList(); renderStage(); loadFxIntoPanel();
      });
    });
  }

  function delGroup(gid) {
    var idx = groupIndices().filter(function (g) { return slides[g[0]].group_id === gid; })[0];
    if (!idx) return;
    if (groupIndices().length <= 1) { toast("至少保留一组幻灯片"); return; }
    var removeSet = {};
    idx.forEach(function (i) { removeSet[i] = true; });
    slides = slides.filter(function (_, i) { return !removeSet[i]; });
    data.slides = slides;
    current = Math.min(current, slides.length - 1);
    renderList(); renderStage();
  }

  function moveGroup(gid, dir) {
    var groups = groupIndices();
    var gi = groups.findIndex(function (g) { return slides[g[0]].group_id === gid; });
    var gj = gi + dir;
    if (gj < 0 || gj >= groups.length) return;
    // 交换两组（各占连续索引段）
    var a = groups[gi], b = groups[gj];
    var before = slides.slice(0, a[0]);
    var mid1 = a.map(function (i) { return slides[i]; });
    var between = slides.slice(a[a.length - 1] + 1, b[0]);
    var mid2 = b.map(function (i) { return slides[i]; });
    var after = slides.slice(b[b.length - 1] + 1);
    slides = before.concat(mid2, between, mid1, after);
    data.slides = slides;
    renderList(); renderStage();
  }

  function delSub(i) {
    var idx = groupOf(i);
    if (idx.length <= 1) { toast("这一组只剩一页，请用整组删除"); return; }
    slides.splice(i, 1);
    // 重排该组的 sub_index / sub_count
    reindexGroup(idx[0]);
    data.slides = slides;
    current = Math.min(current, slides.length - 1);
    renderList(); renderStage();
  }

  function reindexGroup(sampleIndex) {
    var idx = groupOf(sampleIndex);
    idx.forEach(function (i, si) {
      slides[i].sub_index = si;
      slides[i].sub_count = idx.length;
      var base = slides[idx[0]].title.replace(/（\d+\/\d+）$/, "");
      slides[i].title = idx.length > 1 ? base + "（" + (si + 1) + "/" + idx.length + "）" : base;
    });
  }

  function mergeWithPrev(i) {
    var idx = groupOf(i);
    var pos = idx.indexOf(i);
    if (pos <= 0) { toast("已经是第一页，没有上一页可合并"); return; }
    var prev = idx[pos - 1];
    // 把当前页正文追加到上一页，删除当前页
    slides[prev].html = (slides[prev].html || "") + (slides[i].html || "");
    slides.splice(i, 1);
    reindexGroup(idx[0]);
    data.slides = slides;
    current = prev;
    renderList(); renderStage();
    toast("已合并到上一子页");
  }

  function addSub(gid) {
    var idx = groupIndices().filter(function (g) { return slides[g[0]].group_id === gid; })[0];
    if (!idx) return;
    var last = idx[idx.length - 1];
    var insertAt = last + 1;
    slides.splice(insertAt, 0, {
      id: Date.now(), group_id: gid, sub_index: idx.length, sub_count: idx.length + 1,
      title: "新子页", html: "<p>点击这里输入…</p>", image: null, image_behind: false,
      kind: "text", free: null, transition: "", notes: "", enter_anim: "", text_scope: ""
    });
    reindexGroup(idx[0]);
    data.slides = slides;
    current = insertAt;
    collapsed[gid] = false;
    renderList(); renderStage(); loadFxIntoPanel();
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
    // 编辑态可滚动查看全部内容（不再 overflow:hidden 截断）；
    // 播放态正文已按块级边界分页，每页内容完整放入 16:9 舞台。
    var overflow = editable ? "overflow:auto" : "overflow:hidden";
    return '<div class="slide-preview" style="position:relative;width:100%;height:100%;padding:40px;' + overflow + '">' + inner + "</div>";
  }

  function renderStage() {
    var stage = $("#stage");
    var s = slides[current];
    if (!s) { stage.innerHTML = ""; return; }
    // 编辑态复用 reveal 的 DOM 结构：.reveal > .slides > section.present
    // 这样主题字号、行距、对齐与播放态完全一致，才是真正的所见所得。
    stage.innerHTML = '<div class="reveal"><div class="slides"><section class="present">' +
      slideHtml(s, true) + "</section></div></div>";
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
    $("#fxTextScope").value = s.text_scope || fx.textScope || "para";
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
    fx.textScope = $("#fxTextScope").value;     // para / line / char
    if (s) s.text_scope = fx.textScope;         // 当前页单独记录粒度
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
    $("#fxTextScope").addEventListener("change", collectFx);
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

  /* ---------- 自动分页：JS 版切割算法（与 Rust 导出器一致） ---------- */
  function ensurePagination() {
    if (!data.pagination) data.pagination = { mode: "chars", budget: 600, blocksPerPage: 4 };
    return data.pagination;
  }

  // 把 HTML 切成完整顶层块级元素（段落/标题/列表/表格/代码块），不切断嵌套
  function splitHtmlBlocks(html) {
    var blocks = [];
    var voidTags = { img: 1, br: 1, hr: 1, input: 1, meta: 1, link: 1 };
    var i = 0;
    while (i < html.length) {
      var c1 = html.charAt(i);
      var c2 = html.charAt(i + 1);
      if (c1 !== "<" || !/[A-Za-z]/.test(c2)) { i++; continue; }
      var start = i;
      var j = i + 1;
      while (j < html.length && /[A-Za-z0-9-]/.test(html.charAt(j))) j++;
      var tag = html.substring(i + 1, j);
      if (voidTags[tag]) {
        while (j < html.length && html.charAt(j) !== ">") j++;
        if (j < html.length) j++;
        blocks.push(html.substring(start, j));
        i = j;
        continue;
      }
      var openPat = "<" + tag;
      var closePat = "</" + tag + ">";
      var depth = 0;
      var k = i;
      var end = html.length;
      while (k < html.length) {
        if (html.charAt(k) === "<") {
          if (html.substr(k, closePat.length) === closePat) {
            depth--;
            if (depth === 0) { end = k + closePat.length; break; }
            k += closePat.length;
            continue;
          } else if (html.substr(k, openPat.length) === openPat) {
            var after = k + openPat.length;
            if (after >= html.length || html.charAt(after) === ">" || html.charAt(after) === " ") depth++;
          }
        }
        k++;
      }
      blocks.push(html.substring(start, end));
      i = end;
    }
    if (blocks.length === 0 && html) blocks.push(html);
    return blocks;
  }

  // 估算可见字符数（去掉标签）
  function visibleLen(html) {
    var n = 0, inTag = false;
    for (var i = 0; i < html.length; i++) {
      var c = html.charAt(i);
      if (c === "<") inTag = true;
      else if (c === ">") inTag = false;
      else if (!inTag) n++;
    }
    return n;
  }

  // 按配置把 HTML 分成子页 HTML 数组
  function paginateHtml(html, cfg) {
    var blocks = splitHtmlBlocks(html);
    if (!blocks.length) return [""];
    var pages = [], cur = "", curLen = 0, curBlocks = 0;
    var mode = cfg.mode || "chars";
    blocks.forEach(function (block) {
      var len = visibleLen(block);
      var needBreak = false;
      if (cur) {
        if (mode === "blocks") needBreak = curBlocks >= Math.max(1, cfg.blocksPerPage || 4);
        else if (mode === "heading") needBreak = /^<h[123]/.test(block);
        else needBreak = curLen + len > Math.max(1, cfg.budget || 600);
      }
      if (needBreak) { pages.push(cur); cur = ""; curLen = 0; curBlocks = 0; }
      cur += block; curLen += len; curBlocks++;
    });
    if (cur) pages.push(cur);
    if (!pages.length) pages.push("");
    return pages;
  }

  // 重切某一个组：startIdx 为组内任一子页索引；拼接组内所有 html → 按配置重切 → 替换组内子页
  function repaginateGroup(startIdx, cfg) {
    var idx = groupOf(startIdx);
    if (!idx.length) return;
    var gid = slides[idx[0]].group_id;
    var first = slides[idx[0]];
    var fullHtml = idx.map(function (i) { return slides[i].html || ""; }).join("");
    var pages = paginateHtml(fullHtml, cfg);
    var baseTitle = (first.title || "").replace(/（\d+\/\d+）$/, "");
    var newSlides = pages.map(function (html, si) {
      return {
        id: si === 0 ? first.id : -(Math.abs(first.id) * 1000 + si),
        title: pages.length > 1 ? baseTitle + "（" + (si + 1) + "/" + pages.length + "）" : baseTitle,
        html: html,
        image: si === 0 ? (first.image || null) : null,
        image_behind: si === 0 ? !!first.image_behind : false,
        kind: first.kind || "text",
        free: si === 0 ? (first.free || null) : null,
        transition: first.transition || "",
        notes: first.notes || "",
        enter_anim: first.enter_anim || "",
        text_scope: first.text_scope || "",
        group_id: gid,
        sub_index: si,
        sub_count: pages.length
      };
    });
    var start = idx[0];
    Array.prototype.splice.apply(slides, [start, idx.length].concat(newSlides));
    // 维护 current 指向
    if (current >= start && current < start + idx.length) current = start;
    else if (current >= start + idx.length) current += (pages.length - idx.length);
  }

  function repaginateAll() {
    syncFromStage();
    var cfg = ensurePagination();
    // 从后往前重切，避免前面的组切分后索引变化影响后面的组
    var starts = groupIndices().map(function (g) { return g[0]; }).sort(function (a, b) { return b - a; });
    starts.forEach(function (s) { repaginateGroup(s, cfg); });
    data.slides = slides;
    current = Math.max(0, Math.min(current, slides.length - 1));
    renderList(); renderStage(); loadFxIntoPanel(); updatePgPreview();
    toast("已按新设置重新分页全部组");
  }

  function repaginateCurrentGroup() {
    syncFromStage();
    var cfg = ensurePagination();
    repaginateGroup(current, cfg);
    data.slides = slides;
    renderList(); renderStage(); loadFxIntoPanel(); updatePgPreview();
    toast("已重新分页当前组");
  }

  function updatePgVisibility() {
    var mode = $("#pgMode").value;
    $("#pgCharsRow").style.display = mode === "chars" ? "" : "none";
    $("#pgBlocksRow").style.display = mode === "blocks" ? "" : "none";
    $("#pgHeadingRow").style.display = mode === "heading" ? "" : "none";
  }

  // 预览：按当前配置重切后会有多少页（不实际修改）
  function updatePgPreview() {
    var cfg = ensurePagination();
    var groups = groupIndices();
    var total = 0;
    groups.forEach(function (idx) {
      var full = idx.map(function (i) { return slides[i].html || ""; }).join("");
      total += paginateHtml(full, cfg).length;
    });
    var el = $("#pgPreview");
    if (el) el.textContent = "当前 " + groups.length + " 组 / " + slides.length + " 页 · 重切后 " + total + " 页";
  }

  function initPaginationPanel() {
    var cfg = ensurePagination();
    $("#pgMode").value = cfg.mode || "chars";
    $("#pgBudget").value = cfg.budget || 600;
    $("#pgBudgetVal").textContent = cfg.budget || 600;
    $("#pgBlocks").value = cfg.blocksPerPage || 4;
    $("#pgBlocksVal").textContent = cfg.blocksPerPage || 4;
    updatePgVisibility();
    updatePgPreview();
    $("#pgMode").addEventListener("change", function () {
      cfg.mode = this.value; updatePgVisibility(); updatePgPreview();
    });
    $("#pgBudget").addEventListener("input", function () {
      $("#pgBudgetVal").textContent = this.value; cfg.budget = +this.value; updatePgPreview();
    });
    $("#pgBlocks").addEventListener("input", function () {
      $("#pgBlocksVal").textContent = this.value; cfg.blocksPerPage = +this.value; updatePgPreview();
    });
    $("#pgApplyAll").addEventListener("click", repaginateAll);
    $("#pgApplyGroup").addEventListener("click", repaginateCurrentGroup);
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

  // 把文本节点拆成逐字 span；保留原有行内样式
  function wrapChars(frag) {
    var existing = $$(".fx-char", frag);
    if (existing.length) return existing;
    var walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var text = node.nodeValue || "";
      if (!text || !text.trim()) return;
      var box = document.createDocumentFragment();
      for (var i = 0; i < text.length; i++) {
        var ch = text.charAt(i);
        if (ch === " " || ch === "\n" || ch === "\t") {
          box.appendChild(document.createTextNode(" "));
        } else {
          var span = document.createElement("span");
          span.className = "fx-char";
          span.textContent = ch;
          box.appendChild(span);
        }
      }
      node.parentNode.replaceChild(box, node);
    });
    return $$(".fx-char", frag);
  }

  // 把作者手动断行（<br>）拆成逐行 span；保留原有行内样式
  function wrapLines(frag) {
    var existing = $$(".fx-line", frag);
    if (existing.length) return existing;
    var blocks = $$("p,h1,h2,h3,h4,h5,h6,li,blockquote", frag);
    if (!blocks.length) blocks = [frag];
    blocks.forEach(function (block) {
      var html = block.innerHTML || "";
      if (!html) return;
      var parts = html.split(/<br\s*\/?>/i);
      block.innerHTML = parts.map(function (p) {
        return '<span class="fx-line">' + p + "</span>";
      }).join("<br>");
    });
    return $$(".fx-line", frag);
  }

  function textTargets(section, scope) {
    var frags = $$(".frag", section);
    if (!frags.length || !scope || scope === "para") return frags;
    var out = [];
    frags.forEach(function (frag) {
      out = out.concat(scope === "char" ? wrapChars(frag) : wrapLines(frag));
    });
    return out.length ? out : frags;
  }

  // GSAP / anime.js 都不可用时，用 CSS 关键帧做等价的逐级动画
  function cssStagger(targets, mode, scope) {
    if (!targets.length || !mode) return;
    targets.forEach(function (el, i) {
      el.classList.remove("fade", "rise", "zoom", "pop", "blur", "run");
      void el.offsetWidth;
      el.classList.add("fx-anim", mode);
      el.style.animationDelay = (i * (scope === "char" ? 0.035 : 0.09)).toFixed(3) + "s";
      el.classList.add("run");
    });
  }

  function applyFxOnSlide(section, slideIndex) {
    if (slideIndex == null) {
      var f = section && section.getAttribute("data-flat");
      slideIndex = f != null ? +f : -1;
    }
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

    // 文字动画：粒度可为段落 / 逐行 / 逐字，样式可为淡入 / 上浮 / 缩放 / 弹入 / 模糊
    var scope = s.text_scope || fx.textScope || "para";
    var mode = fx.highlight;
    var targets = textTargets(section, scope);
    if (mode && targets.length) {
      if (window.gsap) {
        var from = { opacity: 0 };
        var to = { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", duration: .6,
          stagger: scope === "char" ? .035 : (scope === "line" ? .09 : .16),
          ease: mode === "pop" ? "back.out(1.7)" : "power2.out", overwrite: true };
        if (mode === "rise") from.y = 24;
        if (mode === "zoom") from.scale = .86;
        if (mode === "pop") from.scale = .55;
        if (mode === "blur") from.filter = "blur(8px)";
        try { window.gsap.fromTo(targets, from, to); } catch (e) { cssStagger(targets, mode, scope); }
      } else if (window.anime && ["fade", "rise", "zoom"].indexOf(mode) >= 0) {
        try {
          var cfg = { targets: targets, opacity: [0, 1], duration: 600,
            delay: window.anime.stagger(scope === "char" ? 35 : 90) };
          if (mode === "rise") cfg.translateY = [24, 0];
          if (mode === "zoom") cfg.scale = [.86, 1];
          window.anime(cfg);
        } catch (e) { cssStagger(targets, mode, scope); }
      } else {
        cssStagger(targets, mode, scope);
      }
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
  // 构造单个 reveal <section>：正文只读 + 入场动画 + 演讲者备注
  // flat 为其在扁平 slides 数组中的索引，供动画/撒花精确定位
  function buildSection(s, flat) {
    var attrs = s.transition ? ' data-transition="' + esc(s.transition) + '"' : "";
    attrs += ' data-flat="' + flat + '"';
    var notes = s.notes ? "<aside class='notes'>" + esc(s.notes) + "</aside>" : "";
    var anim = s.enter_anim || (data.fx && data.fx.enter) || "";
    var animCls = anim ? " animate__animated animate__" + anim : "";
    var preview = slideHtml(s, false).replace('class="slide-preview"', 'class="slide-preview' + animCls + '" data-anim="' + esc(anim) + '"');
    return "<section" + attrs + ">" + preview + notes + "</section>";
  }

  function enterPlayer() {
    syncFromStage();
    saveLocal();
    // 关键：reveal.js 用 document.querySelector('.reveal') 取第一个容器。
    // 编辑态 #stage 里也有一个 .reveal，且在 DOM 中排在播放容器之前。
    // 必须清空 #stage，否则 reveal 初始化到隐藏的编辑容器上 → 播放页空白。
    // 内容已由 syncFromStage 存回 slides，退出播放时 renderStage 会重建。
    var stage = $("#stage");
    if (stage) stage.innerHTML = "";
    document.body.classList.add("playing");
    editorMode = false;
    var cfg = currentSettings();

    // 自定义 CSS 注入
    var styleEl = $("#customStyle") || document.createElement("style");
    styleEl.id = "customStyle";
    styleEl.textContent = cfg.customCss || "";
    document.head.appendChild(styleEl);

    // 构造 reveal 的 section：同一 group 的子页放进外层 section 内，形成垂直堆叠。
    // 左右方向键切换组，上下方向键切换组内子页——长卡片内容一页不落全部可见。
    var deck = $("#playerDeck");
    deck.innerHTML = groupIndices().map(function (idx) {
      var inner = idx.map(function (i) {
        return buildSection(slides[i], i);
      }).join("");
      if (idx.length === 1) {
        // 单页组：直接作为外层 section
        return buildSection(slides[idx[0]], idx[0]);
      }
      return "<section>" + inner + "</section>";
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
      // 取真正播放的第一页（可能是外层组的第一个子 section）
      var first = $("#playerDeck section section") || $("#playerDeck section");
      applyFxOnSlide(first, null);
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
    applyFxOnSlide(section, null); // 从 section 的 data-flat 读取精确索引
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

  /* ---------- Emoji / 图形装饰 ---------- */
  function insertDecoration(html) {
    var s = slides[current];
    var el = $("#stage [data-field='html']");
    if (!s || !el) return;
    el.focus();
    var sel = window.getSelection();
    if (sel && lastCaretRange && $("#stage").contains(lastCaretRange.commonAncestorContainer)) {
      try { sel.removeAllRanges(); sel.addRange(lastCaretRange); } catch (e) {}
    } else if (sel) {
      var r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    var done = false;
    try { done = document.execCommand("insertHTML", false, html); } catch (e) {}
    if (!done) el.innerHTML += html;
    s.html = el.innerHTML;
    updatePgPreview();
    toast("已插入到当前页");
  }

  function initDecoPanel() {
    var emojiBox = $("#emojiGrid");
    if (emojiBox) {
      emojiBox.innerHTML = EMOJIS.map(function (e) {
        return '<button type="button" class="deco-btn" data-emoji="' + e + '" title="插入 ' + e + '">' + e + "</button>";
      }).join("");
      emojiBox.addEventListener("click", function (ev) {
        var b = ev.target.closest("button[data-emoji]");
        if (!b) return;
        var e = b.getAttribute("data-emoji");
        insertDecoration('<span class="deco-emoji" style="font-size:1.6em;vertical-align:middle">' + e + "</span>&nbsp;");
      });
    }
    var shapeBox = $("#shapeGrid");
    if (shapeBox) {
      shapeBox.innerHTML = [
        '<button type="button" class="deco-btn" data-shape="star" title="星形">★</button>',
        '<button type="button" class="deco-btn" data-shape="arrow" title="箭头">➜</button>',
        '<button type="button" class="deco-btn" data-shape="circle" title="圆点">●</button>',
        '<button type="button" class="deco-btn" data-shape="badge" title="重点徽章">重点</button>',
        '<button type="button" class="deco-btn" data-shape="line" title="分隔线">━</button>'
      ].join("");
      shapeBox.addEventListener("click", function (ev) {
        var b = ev.target.closest("button[data-shape]");
        if (!b) return;
        var name = b.getAttribute("data-shape");
        insertDecoration('<span class="deco-shape" data-shape="' + name + '">' + (SHAPES[name] || "") + "</span>&nbsp;");
      });
    }
    document.addEventListener("selectionchange", function () {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var node = sel.anchorNode;
      if (node && $("#stage") && $("#stage").contains(node)) {
        lastCaretRange = sel.getRangeAt(0).cloneRange();
      }
    });
  }

  /* ---------- 保存 ---------- */
  function saveLocal() {
    var cfg = currentSettings();
    collectFx();
    ensurePagination();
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
    var sections = groupIndices().map(function (idx) {
      if (idx.length === 1) return buildSection(slides[idx[0]], idx[0]);
      return "<section>" + idx.map(function (i) { return buildSection(slides[i], i); }).join("") + "</section>";
    }).join("");
    var extraCss = (data.customCss || "") + "\n" + FX_DECO_CSS;
    var js = "window.__STANDALONE__=true;window.__SLIDES__=" + JSON.stringify(data) + ";\n" +
      revealJs + "\n" +
      "new Reveal({transition:'" + (data.transition || "slide") + "',autoSlide:" + (data.auto_slide || 0) +
      ",loop:" + (data.loop_slides ? "true" : "false") + ",controls:true,progress:true,slideNumber:true}).initialize();" +
      "\n(function(){var f=window.__SLIDES__.fx||{};if(f.enter){document.querySelectorAll('.slide-preview').forEach(function(e){e.classList.add('animate__animated','animate__'+f.enter);});}})();" +
      "\n" + STANDALONE_FX_JS;
    return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<link rel="icon" href="data:," />' +
      "<title>" + esc(data.title) + "</title><style>" + (animateCss || "") + "\n" + revealCss + "\n" + themeCss + "\n" +
      extraCss + "\n" + "</style></head><body><div class='reveal'><div class='slides'>" + sections +
      "</div></div><script>" + js + "</script></body></html>";
  }

  /* ---------- 初始化 ---------- */
  function init() {
    normalizeGroups(); // 兼容老数据：为没有 group_id 的页补唯一组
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
    initDecoPanel();
    initPaginationPanel();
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
      var gid = Date.now();
      slides.push({ id: gid, group_id: gid, sub_index: 0, sub_count: 1,
        title: "新的一页", html: "<h2>新的一页</h2><p>点击这里编辑…</p>",
        image: null, image_behind: false, kind: "text", free: null, transition: "", notes: "", enter_anim: "", text_scope: "" });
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
