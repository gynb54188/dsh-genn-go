#!/bin/sh
# dsh-genn-go 安装脚本（Android / proot / Termux / Linux / macOS 通用）
#
# 做四件事，每件都可回退：
#   1. 把仓库同步到 $DSH_HOME/dsh-go/plugins/dsh-genn-go（原生界面目录）
#   2. 往 profile 的 cordis.patch.yml 里写一条 insert（模块图里挂上本插件）
#   3. 首次落盘注入正文（$DSH_HOME/dsh-genn/inject.md）
#   4. 按开关打引擎补丁（默认打；--plugin-only 跳过）
#
# 用法：
#   sh install.sh --dry            # 只打印会改哪些文件
#   sh install.sh                  # 安装（含补丁层）
#   sh install.sh --plugin-only    # 只装插件，一条补丁不打
#   sh install.sh --root DIR       # 指定引擎包目录
#
# 全程可逆：补丁层的 apply 会先把目标文件复制到
# $DSH_HOME/dsh-genn/patch-backup/<时间戳>/files/ 并生成 restore.sh。
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
NATIVE_DIR="$DSH_HOME_DIR/dsh-go/plugins/dsh-genn-go"
PROFILE_DIR="$DSH_HOME_DIR/profiles/web"
PROFILE_PKG="$PROFILE_DIR/package.json"
PATCH_YML="$PROFILE_DIR/cordis.patch.yml"
PATCH_SCRIPT="$HERE/patches/genn-patch.mjs"

DRY=0
PLUGIN_ONLY=0
ROOT_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry) DRY=1 ;;
    --plugin-only) PLUGIN_ONLY=1 ;;
    --root) shift; ROOT_ARG="${1:-}" ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '%s\n' "$*"; }
run() {
  if [ "$DRY" -eq 1 ]; then
    say "  [dry] $*"
  else
    "$@"
  fi
}

NODE_BIN="${NODE:-node}"
if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
  say "找不到 node。dsh-go 的 proot 里通常自带，或用 NODE=/path/to/node 指定。"
  exit 1
fi
NODE_VER=$("$NODE_BIN" -v 2>/dev/null || echo "?")
say "node：$NODE_VER（$NODE_BIN）"
say "DSH_HOME：$DSH_HOME_DIR"
say "仓库：$HERE"
say ""

# ---- 0. 运行形态（只诊断，不分支） ----
if [ -f "$HERE/lib/runtime.js" ]; then
  say "运行形态：$("$NODE_BIN" "$HERE/lib/runtime.js" 2>/dev/null || echo '?')"
  say ""
fi

# ---- 1. 同步仓库到原生目录 ----
say "[1/4] 同步到原生目录：$NATIVE_DIR"
if [ "$DRY" -eq 1 ]; then
  say "  [dry] rm -rf $NATIVE_DIR && cp -R $HERE $NATIVE_DIR（排除 .git/.sync/node_modules）"
else
  TMP="$NATIVE_DIR.tmp"
  rm -rf "$TMP"
  mkdir -p "$TMP"
  for item in package.json cordis.patch.yml README.md CHANGELOG.md NOTICE LICENSE install.sh lib patches prompts docs scripts skills; do
    [ -e "$HERE/$item" ] || continue
    cp -R "$HERE/$item" "$TMP/"
  done
  rm -rf "$NATIVE_DIR.old"
  [ -d "$NATIVE_DIR" ] && mv "$NATIVE_DIR" "$NATIVE_DIR.old"
  mv "$TMP" "$NATIVE_DIR"
  rm -rf "$NATIVE_DIR.old"
  say "  已复制到 $NATIVE_DIR"
fi
say ""

# ---- 2. 挂进模块图 ----
# 官方机制：profile 的 package.json 声明依赖 → pnpm 装进 profiles/web/node_modules
# → cordis.patch.yml 里用裸名引用才解析得到。
#
# 只写 cordis.patch.yml 不写 package.json 依赖 = 引擎报
#   failed to import: ModuleNotFoundError: Cannot find package 'dsh-genn-go'
# 然后整个条目 inactive（实测在手机上就是这样，插件永远起不来）。
#
# 两条路径都做：
#   A. 有 pnpm 且能联网 → 走官方 dsh plugin add（最正规）
#   B. 没有 pnpm / 离线 → 手工建 node_modules 软链（等价结果，不依赖网络）
say "[2/4] 挂进模块图：$PROFILE_DIR"
if [ "$DRY" -eq 1 ]; then
  say "  [dry] 写 $PROFILE_PKG 的 dependencies: dsh-genn-go = file:$NATIVE_DIR"
  say "  [dry] 在 $PROFILE_DIR/node_modules 建 dsh-genn-go 软链"
  say "  [dry] 若无条目则往 $PATCH_YML 追加 insert"
else
  mkdir -p "$PROFILE_DIR"

  # 2A. package.json 里声明 file: 依赖（pnpm 认这个形态）
  # 文件不存在就新建一个最小 profile 清单：官方 profile 一定有它，
  # 但「手工建的目录」或「刚清过」时可能没有，这时跳过会让 dsh plugin 更新时丢依赖。
  "$NODE_BIN" -e '
    const fs = require("fs");
    const path = require("path");
    const [pkgPath, depName, depPath] = process.argv.slice(1);
    let pkg = {};
    if (fs.existsSync(pkgPath)) {
      try { pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")); } catch { pkg = {}; }
    } else {
      pkg = { name: "dsh-profile-web", private: true, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } } };
      fs.mkdirSync(path.dirname(pkgPath), { recursive: true });
    }
    pkg.dependencies = pkg.dependencies || {};
    pkg.dependencies[depName] = "file:" + depPath;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
    console.log("  dependencies." + depName + " = file:" + depPath);
  ' "$PROFILE_PKG" "dsh-genn-go" "$NATIVE_DIR"

  # 2B. 直接在 node_modules 建软链：不依赖 pnpm 与网络，效果等价
  NM="$PROFILE_DIR/node_modules"
  mkdir -p "$NM"
  rm -rf "$NM/dsh-genn-go"
  if ln -s "$NATIVE_DIR" "$NM/dsh-genn-go" 2>/dev/null; then
    say "  已建软链 $NM/dsh-genn-go → $NATIVE_DIR"
  else
    # Windows / 无软链权限：退回复制（体积 1.3 MB，可接受）
    cp -R "$NATIVE_DIR" "$NM/dsh-genn-go"
    say "  软链失败，已复制到 $NM/dsh-genn-go"
  fi

  # 2C. cordis.patch.yml 里的 insert 条目
  if [ ! -f "$PATCH_YML" ]; then
    cat > "$PATCH_YML" <<YAML
- insert:
    - id: dsh-genn-go
      name: dsh-genn-go
YAML
    say "  已新建 $PATCH_YML"
  elif grep -q "dsh-genn-go" "$PATCH_YML"; then
    say "  cordis.patch.yml 已存在条目，跳过"
  else
    {
      echo ""
      echo "- insert:"
      echo "    - id: dsh-genn-go"
      echo "      name: dsh-genn-go"
    } >> "$PATCH_YML"
    say "  已追加 insert 条目"
  fi
fi
say ""

# ---- 3. 首次落盘注入正文 ----
say "[3/4] 注入正文：$DSH_HOME_DIR/dsh-genn/inject.md"
if [ "$DRY" -eq 1 ]; then
  say "  [dry] 若不存在则从 prompts/n35.md 复制一份"
else
  mkdir -p "$DSH_HOME_DIR/dsh-genn"
  if [ -s "$DSH_HOME_DIR/dsh-genn/inject.md" ]; then
    say "  已存在，保留用户内容（$(wc -c < "$DSH_HOME_DIR/dsh-genn/inject.md") 字节）"
  else
    cp "$HERE/prompts/n35.md" "$DSH_HOME_DIR/dsh-genn/inject.md"
    say "  已落盘（$(wc -c < "$DSH_HOME_DIR/dsh-genn/inject.md") 字节）"
  fi
fi
say ""

# ---- 4. 补丁层 ----
say "[4/4] 补丁层"
if [ "$PLUGIN_ONLY" -eq 1 ]; then
  say "  --plugin-only：一条补丁都不打"
else
  PROBE_ARGS="probe"
  APPLY_ARGS="apply"
  if [ -n "$ROOT_ARG" ]; then
    PROBE_ARGS="$PROBE_ARGS --root $ROOT_ARG"
    APPLY_ARGS="$APPLY_ARGS --root $ROOT_ARG"
  fi

  if [ "$DRY" -eq 1 ]; then
    say "  [dry] $NODE_BIN $PATCH_SCRIPT $PROBE_ARGS"
    say "  [dry] $NODE_BIN $PATCH_SCRIPT $APPLY_ARGS"
  else
    # 先 probe：版本不在适配表就不打（补丁是照旧版源码写的，硬打可能让引擎起不来）
    PROBE_OUT=$("$NODE_BIN" "$PATCH_SCRIPT" $PROBE_ARGS 2>&1 || true)
    say "$PROBE_OUT" | grep -E '引擎版本|生效：' || true
    PROBE_KIND=$(printf '%s' "$PROBE_OUT" | grep '^__RESULT__ ' | tail -1 | sed 's/^__RESULT__ //')
    if printf '%s' "$PROBE_KIND" | grep -q '"supported":false'; then
      say "  引擎版本不在适配表：跳过补丁（注入层不受影响）"
    else
      APPLY_OUT=$("$NODE_BIN" "$PATCH_SCRIPT" $APPLY_ARGS 2>&1 || true)
      say "$APPLY_OUT" | grep -E 'apply：|备份：|!' || true
    fi
  fi
fi
say ""

say "完成。"
say ""
say "注入层现在是【关闭】状态——装上插件不等于开了破甲。"
say "下一步：重启引擎（App 里退出再进），打开「无限N代」面板，点【一键开启】。"
say ""
say "命令行等价操作："
say "  /genn on              打开注入层"
say "  /genn patch probe     看补丁逐条"
say "  /genn doctor          一次体检"
say ""
say "还原："
say "  node \"$PATCH_SCRIPT\" restore"
