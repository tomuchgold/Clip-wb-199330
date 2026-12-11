#!/usr/bin/env python3
"""clip19933027884 激活码生成工具（与 Rust 端 license.rs 算法一致）。

用法：
  python3 tools/gen_license.py 30      # 生成 30 天激活码
  python3 tools/gen_license.py 365     # 生成 365 天激活码
  python3 tools/gen_license.py 0       # 生成永久激活码

把生成的码发给付费用户，用户在软件「设置 → 授权」里输入即可。
"""
import base64
import hashlib
import hmac
import sys
import time

KEY = b"clip19933027884-local-license-v1-9f3a7c2e"


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def sign(payload: str) -> str:
    return b64url(hmac.new(KEY, payload.encode("utf-8"), hashlib.sha256).digest())


def generate(days: int) -> str:
    if days <= 0:
        payload = "perm:1"
    else:
        exp = int(time.time() * 1000) + days * 86_400_000
        payload = f"exp:{exp}"
    return f"CLIP.{b64url(payload.encode('utf-8'))}.{sign(payload)}"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(1)
    try:
        days = int(sys.argv[1])
    except ValueError:
        print("天数必须是整数，0 表示永久")
        sys.exit(1)
    print(generate(days))
