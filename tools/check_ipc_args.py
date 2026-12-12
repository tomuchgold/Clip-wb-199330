#!/usr/bin/env python3
"""静态检查：前端 cmd() 调用的顶层参数 key 必须是 camelCase。

Tauri 2 会把 Rust 命令的 snake_case 参数暴露成 camelCase 给前端，
因此前端命令的顶层参数必须传 camelCase（如 licenseKey / pageId / apiBase）。
若误传 snake_case（license_key），运行时会报
  invalid args ... missing required key licenseKey
此类错误只有点按钮才暴露，编译期发现不了，故加此静态检查。

注意：只检查命令调用的顶层参数。嵌套对象（如 ai_chat 的 req 结构）
的字段命名由后端 serde 属性决定，可能是 snake_case，不在检查范围。

用法：python3 tools/check_ipc_args.py
退出码 0 = 通过，1 = 发现 snake_case 顶层参数。
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"

CALL_RE = re.compile(r"cmd\s*<[^>]*>\s*\(\s*\"([a-z0-9_]+)\"\s*,\s*\{", re.S)
KEY_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\s*:")
IDENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")

bad = []
for f in sorted(SRC.rglob("*.ts")) + sorted(SRC.rglob("*.tsx")):
    text = f.read_text(encoding="utf-8")
    for m in CALL_RE.finditer(text):
        cmd_name = m.group(1)
        i = m.end()  # 指向顶层对象 '{' 之后
        depth = 1
        line_at_start = text[: m.start()].count("\n") + 1
        # 逐字符扫描顶层对象，只收集 depth==1 的 key
        while i < len(text) and depth > 0:
            ch = text[i]
            if ch == "{":
                depth += 1
                i += 1
            elif ch == "}":
                depth -= 1
                i += 1
            elif ch in ('"', "'", "`"):
                # 跳过字符串
                quote = ch
                i += 1
                while i < len(text) and text[i] != quote:
                    if text[i] == "\\":
                        i += 1
                    i += 1
                i += 1
            else:
                km = KEY_RE.match(text, i)
                if km and depth == 1:
                    key = km.group(0).split(":")[0].strip()
                    if "_" in key:
                        line = text[:i].count("\n") + 1
                        fixed = re.sub(r"_([a-z])", lambda x: x.group(1).upper(), key)
                        bad.append((str(f.relative_to(ROOT)), line, cmd_name, key, fixed))
                    i = km.end()
                else:
                    im = IDENT_RE.match(text, i)
                    i = im.end() if im else i + 1

if bad:
    print("发现命令顶层 snake_case 参数（前端应传 camelCase）：")
    for rel, line, cmd, key, fixed in bad:
        print(f"  {rel}:{line}  {cmd}() 参数 '{key}' → 应改为 '{fixed}'")
    sys.exit(1)

n_files = len(list(SRC.rglob("*.ts"))) + len(list(SRC.rglob("*.tsx")))
print(f"OK: 所有 cmd() 顶层参数均为 camelCase（扫描 {n_files} 个文件）")
