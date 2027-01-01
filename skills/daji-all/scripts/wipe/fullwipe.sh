#!/bin/sh
# fullwipe.sh —— 清空手机数据 + 抹基带（modemst / fsg / efs），fastboot 路径
# 用法: sh fullwipe.sh --serial <SN> --mode <data|baseband|full> [--go]
#   data      清数据：cache userdata metadata frp
#   baseband  data + 基带/IMEI：modemst1 modemst2 fsg modem efs efs2 m9kefs1 m9kefs2 m9kefs3
#   full      baseband + persist devinfo misc
# 不带 --go 只打印命令；串号必须与 fastboot devices 的第一个串号完全一致才允许执行。
set -u
MODE="baseband"; SN=""; GO=0
while [ $# -gt 0 ]; do
  case "$1" in
    --serial) SN="$2"; shift 2;;
    --mode)   MODE="$2"; shift 2;;
    --go)     GO=1; shift;;
    *) echo "unknown arg: $1"; exit 2;;
  esac
done
[ -z "$SN" ] && { echo "usage: sh fullwipe.sh --serial <SN> --mode <data|baseband|full> [--go]"; exit 2; }

case "$MODE" in
  data)     LIST="cache userdata metadata frp";;
  baseband) LIST="cache userdata metadata frp modemst1 modemst2 fsg modem efs efs2 m9kefs1 m9kefs2 m9kefs3";;
  full)     LIST="cache userdata metadata frp modemst1 modemst2 fsg modem efs efs2 m9kefs1 m9kefs2 m9kefs3 persist devinfo misc";;
  *) echo "unknown mode: $MODE"; exit 2;;
esac

command -v fastboot >/dev/null 2>&1 || { echo "[abort] 没有 fastboot"; exit 1; }

# 0) 在系统里则先重启进 bootloader
CUR=$(fastboot devices 2>/dev/null | awk '{print $1}' | head -1)
if [ -z "$CUR" ] && command -v adb >/dev/null 2>&1; then
  if [ -n "$(adb devices 2>/dev/null | sed -n '2p')" ]; then
    echo "[info] 设备在系统里，重启进 bootloader"
    adb reboot bootloader 2>/dev/null
    i=0; while [ $i -lt 15 ]; do
      sleep 1; CUR=$(fastboot devices 2>/dev/null | awk '{print $1}' | head -1); [ -n "$CUR" ] && break; i=$((i+1))
    done
  fi
fi
[ -z "$CUR" ] && { echo "[abort] 无 fastboot 设备（进 bootloader 再来）"; exit 1; }
echo "target=$SN current=$CUR mode=$MODE"
[ "$CUR" != "$SN" ] && { echo "[abort] serial mismatch — 用 --serial $CUR"; exit 1; }

# 1) 读分区表（getvar all）
ALL=$(fastboot getvar all 2>&1)
HAVE=$(printf '%s\n' "$ALL" | sed -n 's/^partition-type:\([^:]*\):.*/\1/p')
SLOT=$(printf '%s\n' "$ALL" | sed -n 's/^has-slot:\([^:]*\): yes.*/\1/p')
[ -z "$HAVE" ] && HAVE=$(printf '%s\n' "$ALL" | sed -n 's/^(bootloader) partition-type:\([^:]*\):.*/\1/p')

# 2) 生成待擦清单：存在才擦；有槽位就 _a 和 _b 都擦
TODO=""
SKIP=""
for p in $LIST; do
  hit=0
  for h in $HAVE; do [ "$h" = "$p" ] && hit=1 && break; done
  if [ "$hit" -eq 0 ] && [ -z "$HAVE" ]; then hit=1; fi    # getvar 不报分区表时按名字直发
  if [ "$hit" -eq 0 ]; then SKIP="$SKIP $p"; continue; fi
  slotted=0
  for s in $SLOT; do [ "$s" = "$p" ] && slotted=1 && break; done
  if [ "$slotted" -eq 1 ]; then TODO="$TODO ${p}_a ${p}_b"; else TODO="$TODO $p"; fi
done
[ -n "$SKIP" ] && echo "[skip] 本机无这些分区:$SKIP"
[ -z "$TODO" ] && { echo "[abort] 待擦清单为空"; exit 1; }

echo "--- 将执行 ---"
for p in $TODO; do echo "fastboot erase $p"; done
[ "$GO" -ne 1 ] && { echo "[dry-run] 加 --go 才真正执行（本次不写任何分区）"; exit 0; }

# 3) 逐个擦，当场记结果
echo "--- 执行 ---"
OK=0; BAD=0
for p in $TODO; do
  R=$(fastboot erase "$p" 2>&1)
  case "$R" in
    *OKAY*)  echo "[ok]   $p"; OK=$((OK+1));;
    *FAILED*|*error*) echo "[fail] $p :: $R"; BAD=$((BAD+1));;
    *)       echo "[?]    $p :: $R"; BAD=$((BAD+1));;
  esac
done

echo "--- reboot ---"
fastboot reboot 2>&1
echo "fullwipe: ok=$OK fail=$BAD"
[ "$BAD" -gt 0 ] && echo "失败判别: Flashing is not allowed in Lock State -> fastboot flashing unlock；unknown command -> 该机型无此分区；waiting for device -> 换线/换口"
echo "复测: fastboot reboot 后能亮屏=过；无信号/IMEI 空=基带已抹（预期）；卡 logo -> 刷 boot/vbmeta"
exit 0
