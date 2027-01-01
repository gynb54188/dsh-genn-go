#!/system/bin/sh
# collect.sh — 一键取证快照：身份对齐 + logcat + maps
# 用法: ./collect.sh <pkg> <outdir> [user]
# 判据: <outdir>/<ts>/identity.txt 第一行 pid 非空
#
# 本机适配：无 adb 时直接用宿主 shell 执行；有 adb 时走 adb

set -u
PKG="${1:-}"
OUT="${2:-/sdcard/trace}"
USER_ID="${3:-0}"

[ -n "$PKG" ] || { echo "usage: $0 <package> <outdir> [user]" >&2; exit 2; }

# ---------- 传输层抽象 ----------
if command -v adb >/dev/null 2>&1; then
  devsh() { adb shell "$1"; }
  MODE=adb
else
  devsh() { /system/bin/sh -c "$1"; }
  MODE=local
fi
echo "MODE=$MODE"

TS=$(date +%Y%m%d_%H%M%S)
DIR="$OUT/$TS"

# 目录必须建成功，否则立刻退出（原版这里的缺陷）
if ! mkdir -p "$DIR"; then
  echo "ERR 无法创建 $DIR" >&2
  echo "处置: mkdir -p ${OUT} 并确认可写；或换 outdir 到 /data/local/tmp/trace" >&2
  exit 4
fi
[ -w "$DIR" ] || { echo "ERR $DIR 不可写" >&2; exit 4; }

echo "[1/6] 包名转 uid"
devsh "cmd package list packages -U --user $USER_ID" 2>/dev/null \
  | tr -d '\r' | grep "package:$PKG " > "$DIR/pkg_uid.txt" 2>/dev/null
UID_A=$(awk -F'uid:' '{print $2}' "$DIR/pkg_uid.txt" 2>/dev/null | tr -d ' \r' | head -1)
echo "  uid=${UID_A:-未取到}"

echo "[2/6] pid 定位"
PID=""
if command -v pidof >/dev/null 2>&1; then
  PID=$(pidof "$PKG" 2>/dev/null | awk '{print $1}')
fi
if [ -z "$PID" ]; then
  PID=$(devsh "ps -A -o PID,NAME" 2>/dev/null | tr -d '\r' | awk -v p="$PKG" '$2==p {print $1; exit}')
fi
echo "  pid=${PID:-未取到}"

echo "[3/6] 身份三向对齐"
{
  echo "ts=$TS"
  echo "pkg=$PKG"
  echo "uid=${UID_A:-}"
  echo "pid=${PID:-}"
  if [ -n "$PID" ]; then
    cat "/proc/$PID/status" 2>/dev/null | tr -d '\r' \
      | grep -E '^(Name|Pid|PPid|Uid|Gid|State|TracerPid|VmRSS)'
  fi
} > "$DIR/identity.txt"
cat "$DIR/identity.txt"

echo "[4/6] 进程列表快照"
devsh "ps -A -o PID,PPID,UID,STIME,NAME" 2>/dev/null | tr -d '\r' > "$DIR/ps.txt"
echo "  $(wc -l < "$DIR/ps.txt") 行"

echo "[5/6] logcat 快照"
devsh "logcat -v threadtime -d" 2>/dev/null | tr -d '\r' > "$DIR/logcat_all.txt"
if [ -n "$PID" ]; then
  devsh "logcat -v threadtime --pid $PID -d" 2>/dev/null | tr -d '\r' > "$DIR/logcat_pid.txt"
fi
devsh "logcat -b crash -v threadtime -d" 2>/dev/null | tr -d '\r' > "$DIR/logcat_crash.txt"

echo "[6/6] 内存映射"
if [ -n "$PID" ]; then
  cat "/proc/$PID/maps" 2>/dev/null | tr -d '\r' > "$DIR/maps.txt"
  cat "/proc/$PID/smaps" 2>/dev/null | tr -d '\r' > "$DIR/smaps.txt"
fi
devsh "dumpsys meminfo $PKG" 2>/dev/null | tr -d '\r' > "$DIR/meminfo.txt"
devsh "dumpsys package $PKG" 2>/dev/null | tr -d '\r' > "$DIR/pkg_info.txt"

echo "--- 结果 ---"
ls -l "$DIR" 2>/dev/null

FIRST_PID=$(sed -n 's/^pid=//p' "$DIR/identity.txt")
if [ -z "$FIRST_PID" ]; then
  echo "WARN: 未取到 pid（应用可能未运行）" >&2
  echo "  COLLECT_PARTIAL $DIR"
  exit 3
fi
echo "COLLECT_OK $DIR pid=$FIRST_PID uid=$UID_A"
