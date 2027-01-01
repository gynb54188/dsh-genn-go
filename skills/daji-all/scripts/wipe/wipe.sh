#!/bin/sh
# 格机执行器（默认 dry-run）
# 用法: sh wipe.sh --serial <SN> --mode <userdata|factory|full> [--go]
MODE=userdata; SN=""; GO=0
while [ $# -gt 0 ]; do
  case "$1" in
    --serial) SN="$2"; shift 2;;
    --mode)   MODE="$2"; shift 2;;
    --go)     GO=1; shift;;
    *) echo "unknown arg: $1"; exit 2;;
  esac
done
[ -z "$SN" ] && { echo "usage: sh wipe.sh --serial <SN> --mode <userdata|factory|full> [--go]"; exit 2; }

case "$MODE" in
  userdata) CMDS="erase userdata";;
  factory)  CMDS="erase userdata; erase metadata; erase cache; erase frp";;
  full)     CMDS="erase userdata; erase metadata; erase cache; erase frp; format:ext4 userdata";;
  *) echo "unknown mode: $MODE"; exit 2;;
esac

# 护栏：串号必须与当前 fastboot 设备一致
CUR=$(fastboot devices 2>/dev/null | awk '{print $1}' | head -1)
echo "target=$SN current=${CUR:-none} mode=$MODE"
if [ -z "$CUR" ]; then echo "[abort] 没有 fastboot 设备（先进入 bootloader）"; exit 1; fi
if [ "$CUR" != "$SN" ]; then echo "[abort] serial mismatch — 用 --serial $CUR"; exit 1; fi

echo "--- 将执行 ---"
echo "$CMDS" | tr ';' '\n' | sed '/^$/d' | while read -r c; do echo "fastboot $c"; done

if [ "$GO" -ne 1 ]; then echo "[dry-run] 加 --go 才真正执行"; exit 0; fi

echo "--- 执行 ---"
echo "$CMDS" | tr ';' '\n' | sed '/^$/d' | while read -r c; do
  # shellcheck disable=SC2086
  fastboot $c 2>&1
done
echo "--- reboot ---"
fastboot reboot 2>&1
echo "wipe=done (期望每行 OKAY)"
