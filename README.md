# clip199

A cross-platform lightweight creation tool that turns clipboard content into persistent documents.

> 剪贴板捕获默认开启，直接复制文本或图片即可捕获到素材库；开关状态本地记忆。

- Built with Tauri 2.x, React + TypeScript + Vite + Tailwind, Rust (edition 2021), SQLite (sqlx).
- Domain-separated architecture: capture / library / compose / bridge / platform / db / commands.
- Export pages to HTML or print-friendly PDF. All data stays local.

## Development

```bash
pnpm install
pnpm tauri dev
```

## Build

```bash
pnpm tauri build
```
