#!/system/bin/sh
# ARM64 通用自解压模板（无 base64 / 无 busybox 依赖，只用 toybox）
# 占位符由 build_selfextract.py 替换：@@OFF@@ @@SIZE@@ @@SHA@@ @@NAME@@
# 用法：./run.sh [程序参数...]
set -u

PAYLOAD_OFF=@@OFF@@
PAYLOAD_SIZE=@@SIZE@@
PAYLOAD_SHA=@@SHA@@
PAYLOAD_NAME="@@NAME@@"

log() { echo "[kx] $*" >&2; }
die() { log "$*"; exit 1; }

# 1) 环境判定
ABI=$(getprop ro.product.cpu.abi 2>/dev/null || echo unknown)
case "$ABI" in
  arm64*) ;;
  *) die "abi=$ABI，本包仅支持 arm64-v8a" ;;
esac

# 2) 落地目录：优先 tmpfs
TMP=""
for d in /dev/shm /dev /data/local/tmp; do
  if [ -d "$d" ] && [ -w "$d" ]; then TMP="$d"; break; fi
done
[ -n "$TMP" ] || die "无可用可写目录"

WORK="$TMP/.kx.$$"
mkdir -p "$WORK" 2>/dev/null || die "mkdir 失败: $WORK"
chmod 700 "$WORK" 2>/dev/null

cleanup() { rm -rf "$WORK" 2>/dev/null; }
trap cleanup EXIT INT TERM HUP

# 3) 块提取：dd 取整块，再用 tail 去掉块内偏移，head 截断到精确长度
#    tail -c +N 的 N 从 1 开始，所以块内剩余偏移是 (PAYLOAD_OFF % BS) + 1
BS=4096
SKIP_BLK=$((PAYLOAD_OFF / BS))
SKIP_REST=$((PAYLOAD_OFF % BS))
NEED=$((PAYLOAD_SIZE + SKIP_REST))
CNT_BLK=$(( (NEED + BS - 1) / BS ))

BIN="$WORK/p"
dd if="$0" bs=$BS skip=$SKIP_BLK count=$CNT_BLK 2>/dev/null \
  | tail -c +$((SKIP_REST + 1)) \
  | head -c "$PAYLOAD_SIZE" > "$BIN" || die "提取失败"

# 4) 完整性
SZ=$(wc -c < "$BIN" 2>/dev/null | tr -d ' ')
[ "$SZ" = "$PAYLOAD_SIZE" ] || die "长度不符: $SZ != $PAYLOAD_SIZE"

if command -v sha256sum >/dev/null 2>&1; then
  GOT=$(sha256sum "$BIN" | cut -d' ' -f1)
  [ "$GOT" = "$PAYLOAD_SHA" ] || die "校验失败: $GOT"
  log "校验通过"
else
  log "无 sha256sum，跳过校验"
fi

# 5) 执行（unlink 后再 exec，路径不留）
chmod 700 "$BIN" || die "chmod 失败"
"$BIN" "$@"
RC=$?

# 6) 自删（Linux 允许删除正在执行的脚本文件）
rm -f "$0" 2>/dev/null
exit $RC
