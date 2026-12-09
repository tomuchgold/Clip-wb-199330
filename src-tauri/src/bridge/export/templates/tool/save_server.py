#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
clip19933027884 幻灯片工具 · 本地保存助手（零依赖，仅用 Python 标准库）

作用：
    浏览器（file://）出于安全限制不能直接写回本地文件夹。
    双击同目录的「启动保存服务.bat / .sh」运行本脚本后，
    工具里的「保存编辑」会把数据 POST 到这里，由本脚本写回 slides-data.js。

安全：
    - 只监听 127.0.0.1，不对外网开放。
    - 只写本脚本所在目录的 slides-data.js，不接受任意路径。
    - 写入前备份原文件到 slides-data.js.bak。
"""

import http.server
import json
import os
import socketserver
import sys

PORT = 19933
HERE = os.path.dirname(os.path.abspath(__file__))
DATA_FILE = os.path.join(HERE, "slides-data.js")
BACKUP_FILE = DATA_FILE + ".bak"
MAX_BYTES = 80 * 1024 * 1024  # 80MB，足够内嵌 base64 图片


class Handler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/ping":
            self._json(200, {
                "ok": True,
                "service": "clip19933027884-slide-save",
                "dir": HERE,
                "file": "slides-data.js",
            })
        else:
            self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        if self.path.split("?")[0] != "/save":
            self._json(404, {"ok": False, "error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BYTES:
                self._json(413, {"ok": False, "error": "数据为空或超过 80MB"})
                return
            raw = self.rfile.read(length)
            text = raw.decode("utf-8")
            if "window.__SLIDES__" not in text:
                self._json(400, {"ok": False, "error": "不是有效的 slides-data.js 内容"})
                return
            # 先写临时文件再原子替换，避免半写损坏
            tmp = DATA_FILE + ".tmp"
            if os.path.exists(DATA_FILE):
                try:
                    with open(DATA_FILE, "rb") as fsrc, open(BACKUP_FILE, "wb") as fdst:
                        fdst.write(fsrc.read())
                except OSError:
                    pass
            with open(tmp, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
            os.replace(tmp, DATA_FILE)
            self._json(200, {
                "ok": True,
                "file": DATA_FILE,
                "bytes": length,
            })
        except Exception as exc:  # noqa: BLE001
            self._json(500, {"ok": False, "error": str(exc)})

    def log_message(self, fmt, *args):
        # 精简日志：只打印一行
        sys.stderr.write("[保存服务] " + (fmt % args) + "\n")


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    try:
        with Server(("127.0.0.1", PORT), Handler) as httpd:
            print("=" * 56)
            print("clip19933027884 幻灯片保存服务已启动")
            print("监听: http://127.0.0.1:%d" % PORT)
            print("写回: %s" % DATA_FILE)
            print("保持此窗口开启；在工具里点「保存编辑」即可写回。")
            print("按 Ctrl+C 停止。")
            print("=" * 56)
            httpd.serve_forever()
    except OSError as exc:
        print("启动失败：%s" % exc)
        print("若端口 %d 被占用，关掉其它实例后重试。" % PORT)
        try:
            input("按回车键退出…")
        except EOFError:
            pass
        sys.exit(1)


if __name__ == "__main__":
    main()
