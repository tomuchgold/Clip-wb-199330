#!/usr/bin/env bash
# 上传 workflow 文件到 GitHub（需带 workflow scope 的 classic PAT）
# 用法：GH_TOKEN=你的token bash upload-workflows.sh
set -euo pipefail

REPO_OWNER="tomuchgold"
REPO_NAME="Clip-wb-199330"
BRANCH="main"
BASE="https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}"

if [[ -z "${GH_TOKEN:-}" ]]; then
  echo "错误：请先设置 GH_TOKEN 环境变量（token 需勾选 workflow 权限）" >&2
  exit 1
fi

upload_file() {
  local local_path="$1"
  local remote_path="$2"
  local content_b64 sha=""
  content_b64="$(base64 -w0 "$local_path")"

  # 查询远端是否已存在该文件，存在则带上 sha 更新
  local existing
  existing="$(curl -s -m 30 \
    -H "Authorization: Bearer ${GH_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    "${BASE}/contents/${remote_path}?ref=${BRANCH}")"
  if [[ "$(printf '%s' "$existing" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("sha",""))' 2>/dev/null)" != "" ]]; then
    sha="$(printf '%s' "$existing" | python3 -c 'import sys,json; print(json.load(sys.stdin)["sha"])')"
  fi

  local payload
  if [[ -n "$sha" ]]; then
    payload="$(python3 - "$content_b64" "$sha" <<'PY'
import json,sys
print(json.dumps({"message":"ci: update workflow","content":sys.argv[1],"sha":sys.argv[2],"branch":"main"}))
PY
)"
  else
    payload="$(python3 - "$content_b64" <<'PY'
import json,sys
print(json.dumps({"message":"ci: add workflow","content":sys.argv[1],"branch":"main"}))
PY
)"
  fi

  echo "上传 ${remote_path} ..."
  curl -s -m 60 -X PUT \
    -H "Authorization: Bearer ${GH_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    -H "Content-Type: application/json" \
    -d "$payload" \
    "${BASE}/contents/${remote_path}" \
    | python3 -c 'import sys,json; d=json.load(sys.stdin); print("  ->", d.get("commit",{}).get("sha","ERROR: "+str(d.get("message"))))'
}

upload_file ".github/workflows/ci.yml" ".github/workflows/ci.yml"
upload_file ".github/workflows/release.yml" ".github/workflows/release.yml"
echo "完成。"
