#!/usr/bin/env bash
# setup.sh — 给 daji 抓取技能包准备运行环境
#
# 做三件事：
#   1. 建独立 venv（不动系统 Python）
#   2. 装 scrapling[fetchers,rag]，即 HTTP 指纹通道 + 浏览器通道 + Markdown 转换
#   3. 找一个可用的 Chromium；没有就提示装法（不默认下一整套浏览器，省 150MB+）
#
# 用法：
#   bash setup.sh              # 默认安装
#   bash setup.sh --with-browser  # 连 Chromium 一起装（走 patchright install）
#   bash setup.sh --system      # 装进当前激活的 venv/系统环境，不建新 venv
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WITH_BROWSER=0
SYSTEM=0
for arg in "$@"; do
  case "$arg" in
    --with-browser) WITH_BROWSER=1 ;;
    --system) SYSTEM=1 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
  esac
done

echo "== daji 抓取引擎安装 =="
echo "技能目录: $DIR"

PYBIN="${PYTHON:-python3}"
if ! command -v "$PYBIN" >/dev/null 2>&1; then
  echo "找不到 python3，先装 Python 3.10+" >&2
  exit 1
fi
echo "Python: $("$PYBIN" -V 2>&1)"

if [ "$SYSTEM" -eq 1 ]; then
  TARGET_PY="$PYBIN"
else
  VENV="$DIR/.venv"
  if [ ! -d "$VENV" ]; then
    if command -v uv >/dev/null 2>&1; then
      uv venv "$VENV" >/dev/null
    else
      "$PYBIN" -m venv "$VENV"
    fi
  fi
  if [ -x "$VENV/bin/python" ]; then
    TARGET_PY="$VENV/bin/python"
  else
    TARGET_PY="$VENV/Scripts/python.exe"
  fi
  echo "venv: $VENV"
fi

install_pkgs() {
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$TARGET_PY" "$@"
  else
    "$TARGET_PY" -m pip install --upgrade pip >/dev/null 2>&1 || true
    "$TARGET_PY" -m pip install "$@"
  fi
}

echo "-- 安装 scrapling[fetchers,rag]（HTTP 指纹 + 浏览器 + Markdown）"
install_pkgs "scrapling[fetchers,rag]>=0.5.3"

echo "-- 校验依赖"
"$TARGET_PY" - <<'PY'
import sys
mods = ["scrapling", "curl_cffi", "playwright", "markdownify", "lxml", "cssselect", "orjson"]
bad = []
for m in mods:
    try:
        __import__(m)
        print(f"  ok   {m}")
    except Exception as e:
        bad.append(f"{m}: {e}")
        print(f"  FAIL {m}: {e}")
raise SystemExit(1 if bad else 0)
PY

# --- 浏览器 ---
CHROME=""
for c in /usr/local/bin/chromium /usr/bin/chromium /usr/bin/chromium-browser \
         /usr/bin/google-chrome /usr/bin/google-chrome-stable /opt/google/chrome/chrome; do
  [ -x "$c" ] && CHROME="$c" && break
done

if [ -n "$CHROME" ]; then
  echo "-- 找到浏览器: $CHROME"
elif [ "$WITH_BROWSER" -eq 1 ]; then
  echo "-- 没找到 Chromium，安装（约 150MB）"
  "$TARGET_PY" -m patchright install chromium || "$TARGET_PY" -m playwright install chromium
else
  echo "-- 没找到 Chromium。HTTP 通道不受影响；要用浏览器通道，二选一："
  echo "     bash setup.sh --with-browser"
  echo "     或者装个 Chrome/Chromium 后 export SCRAPLING_EXECUTABLE_PATH=/path/to/chrome"
fi

cat > "$DIR/.env.hint" <<EOF
# 需要时 source 这个文件，或把下面一行写进你的 shell 配置
export SCRAPLING_EXECUTABLE_PATH=${CHROME:-/path/to/chrome}
EOF

echo
echo "== 完成。自检： bash \"$DIR/tools/zs\" selftest"
