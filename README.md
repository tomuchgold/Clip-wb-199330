# ClipCraft

A cross-platform lightweight creation tool that turns clipboard content into persistent documents.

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
