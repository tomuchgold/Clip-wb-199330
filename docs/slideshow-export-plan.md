# 幻灯片工具导出功能规划（v0.6.1）

> 目标：导出一个**本地文件夹形式的幻灯片设计工具**。以 reveal.js 为播放底座，工具自带可视化编辑层。当前页每个块 = 一张幻灯片（方案 C）。用户在工具里选特效、调播放、写自定义代码，最后保存成可直接播放的幻灯片。
>
> 状态：规划确认中，尚未实现。

---

## 1. 已确认的产品决策

| 议题 | 决定 |
|---|---|
| 幻灯片切分 | **方案 C：一个块 = 一张幻灯片** |
| 导出范围 | **当前页的全部块** |
| 播放设置 | 在工具中设置（自动/手动、间隔、循环、特效） |
| 目标格式 | **只做 HTML**，不做 .pptx |
| 技术底座 | **reveal.js 本地外挂**（MIT 许可，纯静态部署，无需构建工具） |
| 工具形态 | **本地文件夹网站**（非单文件），可外挂任意库与素材 |

---

## 2. 为什么选 reveal.js 外挂

你提的"外挂、网站形式、不合并进去"解开了单文件的死结。reveal.js 正好是这套思路的最优底座：

- **播放能力全现成**：转场特效（淡入/推入/缩放/3D 翻转等）、碎片动画、演讲者视图、全屏、进度条、主题系统、键盘/触摸导航——我一行都不用重写。
- **纯静态本地部署**：官方 basic setup 就是把 `dist/` 文件夹里的 `reveal.js` + `reveal.css` + 主题 CSS 放在本地，`index.html` 引用相对路径即可，双击就能看，完全离线。
- **生态可扩展**：插件目录（notes / highlight / markdown / math）按需放进 `lib/reveal/plugin/`，用户也能自己往 `plugins/` 丢自定义 JS/CSS。
- **MIT 许可**：可随应用合法分发。

我的工作收敛成两件事：把块渲染成 `<section>`，以及写一层可视化编辑 UI。播放/特效交给 reveal.js。

---

## 3. 交付目录结构

```
<导出文件夹>/
  index.html              # 工具入口：编辑 / 播放双模式
  editor.js               # 编辑层逻辑（我写）：幻灯片列表、设置面板、保存序列化
  editor.css              # 编辑层样式（我写）
  slides-data.js          # 幻灯片数据（从当前页块渲染出的 JSON）
  lib/
    reveal/
      reveal.js           # 播放底座核心
      reveal.css
      theme/
        black.css white.css solarized.css moon.css serif.css ...
      plugin/
        notes/notes.js    # 演讲者视图（可选）
        highlight/...     # 代码高亮（可选）
  plugins/                # 用户自定义区：丢进来的 JS/CSS 自动加载
  assets/                 # 图片素材（导出时从库里复制出来，不用 base64 撑大 HTML）
```

**图片策略**：文件夹形态下，图片复制成 `assets/` 里的独立文件，HTML 用相对路径引用——比 base64 内嵌更清爽，也方便用户直接替换素材。成品若需要单文件，再提供"打包成单文件"选项（把素材内联回去）。

---

## 4. reveal.js 如何随应用分发

reveal.js 的文件需要随 clip 一起装到用户机器上，导出时复制到目标文件夹。两种方案：

| 方案 | 做法 | 评价 |
|---|---|---|
| **A. 编译进二进制**（推荐） | 把最小文件集（reveal.js + reveal.css + 几个主题）用 `include_bytes!` 内嵌，导出时写出到 `lib/reveal/` | 开发/生产路径一致，不受 Tauri 资源路径差异影响；二进制增大约 1~2MB，可接受 |
| B. bundle.resources | `tauri.conf.json` 配 `bundle.resources`，运行时从 `resource_dir()` 读 | 不增大二进制，但开发/生产资源路径不一致，需额外处理 |

选 A——少一个路径坑，导出逻辑更稳。实现时先把 reveal.js 的 dist 文件下载到 `src-tauri/src/bridge/export/templates/reveal/` 作为源。

---

## 5. 工具设计

一个 `index.html`，两种模式，右上角切换：

### 5.1 编辑模式（默认打开）

- **左侧**：幻灯片缩略图列表，可上下排序、删除、复制。
- **中间**：16:9 舞台，直接显示 reveal.js 渲染效果；文字 `contenteditable` 可直接改，图片可拖动/缩放。
- **右侧**设置面板：
  - **转场特效**：reveal.js 内置全部转场（none/fade/slide/convex/concave/zoom），应用到当前页或全部
  - **背景 / 主题**：主题 CSS 切换 + 自定义背景色、文字色、字体
  - **播放设置**：自动播放开关、间隔（reveal 的 `autoSlide`）、循环、是否默认全屏
  - **演讲者备注**：`aside.notes`（reveal 原生支持，按 S 打开演讲者视图）
- **底部**：「自定义 CSS」「自定义 JS」编辑框 + `plugins/` 目录说明（用户可放任意库）
- **顶部**：「保存」按钮——把当前数据序列化回文件夹（覆盖导出目录）。

### 5.2 播放模式

完全交给 reveal.js：键盘/点击翻页、自动播放、全屏、转场、碎片动画、演讲者视图(S)、进度条。工具只在切换模式时销毁编辑 UI、初始化 Reveal。

### 5.3 保存格式

- **默认**：保存回文件夹结构（可再次编辑，素材仍在 `assets/`）。
- **可选**：「打包成单文件 HTML」——把 CSS/JS/图片内联，生成一个自包含 `.html` 方便分享（用浏览器 Blob 下载）。

---

## 6. 需要改动的文件

| 文件 | 动作 |
|---|---|
| `src-tauri/src/bridge/export/slideshow.rs` | 新增：块 → slide 渲染、写出文件夹、复制 reveal.js 资源 |
| `src-tauri/src/bridge/export/templates/tool/index.html` | 新增：工具页面骨架 |
| `.../tool/editor.js` `editor.css` | 新增：编辑层 |
| `.../tool/reveal/*` | 新增：reveal.js 最小文件集（下载） |
| `src-tauri/src/bridge/export/mod.rs` | 追加 `pub mod slideshow;` |
| `src-tauri/src/bridge/export/html.rs` | 仅调 `render_markdown` 可见性为 `pub(crate)` |
| `src-tauri/src/bridge/snapshot.rs` | 追加 `export_slideshow_tool` |
| `src-tauri/src/commands/bridge.rs` | 追加命令 |
| `src-tauri/src/lib.rs` | 注册命令 |
| `src/features/bridge/api.ts` | 追加 `exportSlideshowTool` |
| `src/app/router.tsx` | 更多菜单加入口 + 选文件夹对话框 |

现有 html/docx/pdf 导出器一行不动。

---

## 7. 测试与验证

- Rust 单测：每块产一张 slide、顺序正确；输出文件夹结构完整；reveal 资源被写出；无外链（除 reveal 自身本地文件）。
- 前端：`tsc` / `npm run build`。
- 全量：`cargo test`、五平台 CI。
- 人工：浏览器打开工具文件夹，验编辑文字、切转场、自动播放、演讲者视图、保存后重开、断网播放。

---

## 8. 版本与节奏

- **v0.6.1** 增量发布。
- 下载 reveal.js → 后端渲染器 + 单测 → 工具模板 → 前端入口 → 验证 → 发布。

---

## 9. 明确不做

- 不做 .pptx。
- 不依赖 CDN。
- 不做块内切分（方案 C 已定）。
- 不做对象级复杂动画（reveal 的碎片动画够用）。

---

## 10. 待确认

1. **保存格式**：默认保存回文件夹（可再编辑）+ 可选打包单文件（方便分享）——这样够吗？还是你更想要别的？
2. 确认后即可开工。
