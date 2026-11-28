# ClipCraft CI/CD 使用说明

## 工作流总览

| 工作流 | 文件 | 触发条件 | 作用 |
|---|---|---|---|
| CI | `.github/workflows/ci.yml` | push/PR 到 `main`、手动 | 前端 typecheck + build；Rust cargo check + test |
| Release | `.github/workflows/release.yml` | 推送 `v*` tag、手动 | 5 个平台并发构建，产物上传 GitHub Release |

## 发布新版本

版本来源于 `src-tauri/tauri.conf.json` 与 `package.json` 中的 `version`，两者需保持一致。

```bash
# 1. 修改版本号（两处）
#   src-tauri/tauri.conf.json  -> "version": "0.2.0"
#   src-tauri/Cargo.toml       -> version = "0.2.0"
#   package.json               -> "version": "0.2.0"

# 2. 提交并打 tag
git add .
git commit -m "chore: bump version to 0.2.0"
git tag v0.2.0
git push origin main
git push origin v0.2.0
```

推送 tag 后，Release 工作流自动启动。`tauri-action` 会把 `__VERSION__` 替换为配置里的版本号，创建名为 `v0.2.0` 的 Release。

## 构建矩阵

| Job | Runner | 产物 |
|---|---|---|
| macOS (Apple Silicon) | `macos-latest` + `aarch64-apple-darwin` | `.dmg`、`.app.tar.gz` |
| macOS (Intel) | `macos-latest` + `x86_64-apple-darwin` | `.dmg`、`.app.tar.gz` |
| Linux (x64) | `ubuntu-22.04` | `.deb`、`.AppImage`、`.rpm` |
| Linux (ARM64) | `ubuntu-22.04-arm` | `.deb`、`.AppImage`、`.rpm` |
| Windows (x64) | `windows-latest` | `.msi`、`.exe` (NSIS) |

五个 job 并发运行，`fail-fast: false` 确保单个平台失败不影响其他平台。同一 tag 下所有产物汇聚到同一个 Release。

## Release 草稿

`releaseDraft: true`，工作流完成后生成的是**草稿 Release**。你需要在 GitHub Release 页面检查产物后手动点击 "Publish release"。如需自动发布，把它改为 `false`。

## macOS 签名说明

当前未配置 Apple Developer 证书，使用 **ad-hoc 签名**（`APPLE_SIGNING_IDENTITY: '-'`）。这能避免 Apple Silicon 从浏览器下载后提示「应用已损坏」，但用户在首次打开时仍需到「系统设置 → 隐私与安全性」中手动允许。

若后续有 Developer ID 证书，可在仓库 Secrets 中配置 `APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_ID`、`APPLE_PASSWORD`、`KEYCHAIN_PASSWORD` 等，并按官方 macOS 签名指南改造 workflow。

## GitHub 仓库设置

`tauri-action` 使用 GitHub 自动签发的 `GITHUB_TOKEN` 创建 Release，无需额外配置 PAT。需确认仓库已开启：

`Settings → Actions → General → Workflow permissions → Read and write permissions`

否则会出现 `Resource not accessible by integration` 错误。

## 后续可选项

- **Windows 代码签名**：需 EV/OV 证书，配置 `WINDOWS_CERTIFICATE` 等 secrets 并接入 `tauri-action` 的签名参数。
- **自动更新器**：Tauri updater 需要签名密钥与本仓库 Release 配合，当前未启用。
