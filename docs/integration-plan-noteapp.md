# clip19933027884 × noteapp 编辑能力融合规划

> 参考项目：`tomuchgold/noteapp`（NotePP v0.30.0，Tauri 2 + React 19 + CodeMirror 6）
> 目标项目：clip19933027884 v0.4.2（Tauri 2 + React 18 + Zustand，块式富文本创作）
> 状态：**规划阶段，尚未实现**

---

## 0. 一句话结论

noteapp 里值得拿的不是「编辑器内核」，而是**围绕编辑的那些工具能力**：选区 AI、片段、查找替换、标注、文本变换、TTS。
CodeMirror 那套（语法高亮 / 行号 / 折叠 / 多光标 / 列编辑 / 大文件分块）**不要拿**——它服务的是「写代码」，clip 是「写文章」，引入它会推翻块模型、图片自由层和拖拽体系。

---

## 1. 两个项目的本质差异

| 维度 | noteapp | clip19933027884 |
|---|---|---|
| 定位 | 类 Notepad++ 的**文本 / 代码编辑器** | 剪贴板原料驱动的**块式富文本创作工具** |
| 文档模型 | 单个纯文本字符串 + 文件路径 | 多个 Page，每页若干 Block（text / image / divider），块可拖序、图片可自由层 |
| 编辑内核 | CodeMirror 6（25+ 语言、行号、折叠、多光标、列选） | contentEditable + 自研轻量 Markdown |
| 数据落点 | 文件系统 + localStorage 设置 | SQLite（pages / blocks / clipboard_items）+ 资产目录 |
| 导出 | HTML / PDF | HTML / 标准 Word .docx，图片 base64 内嵌、大图压缩 |

**关键推论**：noteapp 的工具算法大体是「整篇纯文本 + 字符 offset」，clip 是「块数组 + 局部 offset」。
可以移植**算法思想与交互设计**，但不能直接复制代码——offset 必须映射到 `(blockId, 块内偏移)`。

---

## 2. 能力全景与取舍

图例：**✅ 融合** / **🔧 改造后融合** / **⏸ 暂缓** / **❌ 不融合**

| noteapp 能力 | 实现位置 | 对 clip 的价值 | 决定 |
|---|---|---|---|
| 选区 AI：解释 / 润色 / 提炼 / 翻译 / 注释 / 自定义指令，结果可复制 / 插入 / 替换 | `src-tauri/src/ai.rs`（478 行，OpenAI 兼容 `/chat/completions`，多厂商、流式） | ★★★★★ clip 完全空白，创作工具最刚需 | **✅ 第一梯队** |
| 片段 Snippet：缩写 + Tab 展开，支持 `${DATE}` `${NOW}` `${TIME}` `${CLIPBOARD}` | `src/lib/snippets.ts`（147 行，localStorage，JSON 导入导出） | ★★★★ `${CLIPBOARD}` 与剪贴板工具绝配，成本极低 | **✅ 第一梯队** |
| 查找替换：正则 / 大小写 / 全字 / 全部替换 / 逐条预览勾选 | `src/lib/search.ts`（311 行纯算法）+ `FindBar.tsx` | ★★★★ clip 多页多块，全文查找很自然 | **🔧 第一梯队**（适配块模型） |
| 标注：高亮 / 下划线 / 备注，位置随文本编辑自动重定位，导航面板可跳转 / 朗读 / 复制 / 插入 | `annotations.ts` + `AnnoPanel.tsx` | ★★★ clip 已有 `==mark==`，但无备注与导航 | **🔧 第二梯队** |
| 文本变换：大小写 / 行排序 / 去重 / 去空行 / 增删空行 | `keymap.ts` 命令表 | ★★★ 纯算法，接入选区工具栏即可 | **✅ 第二梯队** |
| TTS 朗读：系统 speechSynthesis（零配置离线）+ OpenAI 兼容接口 | `tts.ts`（120 行） | ★★★ 校对长文有用，实现便宜 | **✅ 第二梯队** |
| 自定义快捷键：命令注册表 + 冲突检测 + 用户覆盖 | `keymap.ts`（160 行） | ★★★ 提升「顺手」程度 | **✅ 第二梯队** |
| 会话恢复：重启还原上次标签 | session localStorage | ★★★ clip 已有 SQLite，做起来更稳 | **✅ 第二梯队** |
| AI 生图：`/images/generations`，b64_json 转 data URL | `ai.rs` 后半段 | ★★★ 与「插入图片」流程契合 | **✅ 第二梯队** |
| KaTeX 公式：`$$...$$` 块级 / `$...$` 行内，跳过代码块 | `markdown.ts` 同步渲染 | ★★★ 创作常需 | **⏸ 第三梯队**（仅 HTML，Word 降级为文本） |
| 本地 JSON 备份 | 改造 `backup.ts`（原为 GitHub Gist） | ★★ 数据可靠性 | **⏸ 第三梯队**（去掉 Gist，改本地导出 / 导入） |
| Mermaid 图表：代码块异步渲染 | `markdown.ts` + CDN | ★★ 导出自包含 HTML 依赖外网 CDN，破坏离线 | **❌** |
| highlight.js 代码高亮 | `markdown.ts` | ★★ clip 代码块场景少；前后端三处渲染需同步 | **❌** |
| 语法高亮 25 语言 / 行号 / 折叠 / 括号匹配 / 多光标 / 列编辑 / 大文件分块 | CodeMirror 6 内核 | ★ 代码编辑器专属，与块模型正面冲突 | **❌** |
| 文件对比 Diff / 文件夹浏览 / 编码检测 / 换行符切换 | `DiffView.tsx` / `commands.rs` | ★ clip 没有「文件」概念，有 Page + Block | **❌** |
| 宏录制回放 | `macros.ts` + `MacroDialog.tsx` | ★★ 块编辑器里「动作序列」难定义；片段已覆盖静态重复 | **❌** |
| GitHub Gist 云备份 | `backup.ts` + Rust gist 命令 | ★ 需用户额外 Token，与本地优先冲突 | **❌**（改本地备份） |
| 多标签编辑 / 三栏布局 / 拖动条双击复位 | `TabBar` / `Splitter` / `layout.ts` | ★ clip 已有 PageList、默认/紧凑布局、可拖动分隔线 | **已有等价物** |

---

## 3. 分梯队路线图

### 第一梯队 · v0.5.0「写得更快」
目标：把创作最高频的三个动作补齐，且不碰数据模型。

1. **选区 AI 操作**（最大收益）
2. **片段展开**（最低成本）
3. **跨块查找替换**（适配块模型）

### 第二梯队 · v0.5.1「用得更顺」
4. 标注 + 标注导航面板
5. 文本变换（大小写 / 排序 / 去重 / 空行）
6. TTS 朗读（先做系统引擎）
7. 自定义快捷键 + 冲突检测
8. 会话恢复
9. AI 生图（插入图片链路）

### 第三梯队 · v0.5.2「锦上添花」
10. KaTeX 公式（仅 HTML 预览与导出，Word 降级）
11. 本地 JSON 备份 / 恢复（不含云）

### 明确不做
CodeMirror 内核全套、Mermaid、代码高亮、Diff、文件夹/编码/换行、宏录制、Gist 云备份。

---

## 4. 第一梯队详细设计

### 4.1 选区 AI 操作

**后端**：新增 `src-tauri/src/ai.rs`，移植 noteapp 的核心调用：

- 统一走 OpenAI 兼容 `/chat/completions`，Rust 侧发请求（WebView 直连会被 CORS 拦）。
- 配置：`base_url` / `api_key` / `model`，存 SQLite settings 表或本地配置。
- 命令：`ai_chat(messages, model)` 返回文本；先做非流式，流式可留到后续。
- 预设动作提示词：润色 / 提炼要点 / 中英互译 / 解释 / 生成注释 / 自定义指令。
- 新增依赖：`reqwest = { version = "0.12", features = ["json"] }`。

**前端**：

- 在 `TextBlock.tsx` 现有选区工具条加「AI ▾」下拉。
- 选中文字 → 点动作 → 结果弹窗：`复制 / 插入光标处 / 替换选中`。
- 新增 `src/features/ai/api.ts`、`src/features/ai/AiMenu.tsx`、`src/features/ai/AiResultDialog.tsx`。
- 补一个 `src/features/ai/settings.ts` 管理厂商预设（DeepSeek / Kimi / 智谱 / OpenAI / 自定义）。

**风险**：用户需自备 Key；必须在 UI 明确「Key 只存本地、请求直连厂商」。

### 4.2 片段 Snippet

- 新增 `src/features/compose/snippets.ts`，移植 `snippets.ts` 的 CRUD / 占位符 / 导入导出，存储键改为 `clip.snippets`。
- 占位符保留 `${NOW}` `${DATE}` `${TIME}`，**把 `${CLIPBOARD}` 改成读取最近一条原料**，这才符合 clip 的语义。
- 在文本块编辑态监听 `Tab`：光标前单词命中缩写 → 展开。注意与表格单元格 Tab 导航冲突，表格内不触发。
- 管理入口放 `ComposeToolbar` 的「工具」区，新增 `SnippetDialog.tsx`。
- 预置片段：`now` / `todo` / `divider` / `签名`。

### 4.3 跨块查找替换

- 新增 `src/features/compose/search.ts`，移植 `search.ts` 的算法层：`findAll` / `nextIndex` / `applyCase` / `replaceAll` / `replacePreviews` / `applySelectedReplacements`。
- **适配层**：把每页的 text 块拼成「逻辑全文」并记录 `offset → (blockId, 局部偏移)` 映射；替换后按映射回写各块 `contentText`。
- 正则 / 全字 / 大小写三选项；全字边界判定的 `WORD_RE` 含中文，保留。
- UI：可拖动浮窗 `FindBar.tsx`（参考 noteapp 的浮窗交互，但不依赖 CodeMirror），`Ctrl+F` 唤起、`F3` 下一处。
- 替换预览逐条勾选是亮点，但要限制 `max=2000` 防止大文档卡死。

---

## 5. 第二梯队详细设计（简）

| 能力 | 落点 | 关键取舍 |
|---|---|---|
| 标注 + 导航 | `src/features/compose/annotations.ts` + `AnnoPanel.tsx` | **不写进 contentText**，用按 `pageId:blockId` 的 sidecar 存储，避免污染正文与导出；导出时可选择「把备注附在文末」 |
| 文本变换 | `TextBlock.tsx` 选区工具条「更多」菜单 | 纯前端字符串处理，只作用于当前块 |
| TTS | `src/features/compose/tts.ts` | 只做系统 speechSynthesis；OpenAI 引擎复用 AI 配置，不另起一套 Key |
| 快捷键 | `src/features/compose/keymap.ts` | 命令注册表 + `normalizeEvent` + `conflictsOf`；已有全局快捷键（捕获开关）要纳入冲突检测 |
| 会话恢复 | SQLite `settings` 表 | 记录 `last_page_id` / 展开状态，启动时恢复 |
| AI 生图 | 复用 `ai.rs` 的 `ai_image` | 生成结果走现有 `asset_store_file` 落盘，插入为新图片块 |

---

## 6. 需要你拍板的三件事

1. **AI 引擎**：先只支持 OpenAI 兼容接口（你填 Key 和 Base URL），还是内置几家预设一键选？
   我建议内置 DeepSeek / Kimi / 智谱 / OpenAI 预设 + 自定义，Key 只存本地。
2. **第一梯队顺序**：按上面的 AI → 片段 → 查找替换走，还是你更想先要某个？
3. **标注存储**：sidecar（不改正文、不改导出，但换设备要单独备份）还是写进正文（跟随导出，但正文会多出标记语法）？
   我建议 sidecar。

确认后我就按第一梯队开工，沿用每轮「编译验证 + 发布 Release」的节奏。
