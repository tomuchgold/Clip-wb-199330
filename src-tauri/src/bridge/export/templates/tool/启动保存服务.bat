@echo off
title clip19933027884 幻灯片保存服务
cd /d "%~dp0"
echo 正在启动保存服务，请保持此窗口开启...
python "%~dp0save_server.py"
if errorlevel 1 (
  echo.
  echo 启动失败：未找到 Python，或端口被占用。
  echo 请先安装 Python 3（安装时勾选 Add Python to PATH），再重新双击本文件。
  pause
)
