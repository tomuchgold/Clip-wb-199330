#!/bin/sh
# macOS / Linux 双击或用终端运行：启动幻灯片保存服务
cd "$(dirname "$0")" || exit 1
echo "正在启动保存服务，请保持此窗口开启..."
if command -v python3 >/dev/null 2>&1; then
  python3 save_server.py
elif command -v python >/dev/null 2>&1; then
  python save_server.py
else
  echo "启动失败：未找到 Python 3。请先安装 Python 3 后重试。"
fi
