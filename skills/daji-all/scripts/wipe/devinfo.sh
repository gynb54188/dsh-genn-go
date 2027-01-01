#!/bin/sh
# 设备盘点（只读）：adb 段 + fastboot 段 + 9008 判定
# 用法: sh devinfo.sh
say(){ echo "$@"; }
has(){ command -v "$1" >/dev/null 2>&1; }
out=""

say "== adb =="
if has adb; then
  devs=$(adb devices 2>/dev/null | sed -n '2,$p' | sed '/^\s*$/d')
  if [ -n "$devs" ]; then
    echo "$devs"
    sn=$(echo "$devs" | head -1 | awk '{print $1}')
    st=$(echo "$devs" | head -1 | awk '{print $2}')
    if [ "$st" = "device" ]; then
      echo "[model] $(adb -s "$sn" shell getprop ro.product.model 2>/dev/null | tr -d '\r')"
      echo "[build] $(adb -s "$sn" shell getprop ro.build.display.id 2>/dev/null | tr -d '\r')"
      echo "[slot ] $(adb -s "$sn" shell getprop ro.boot.slot_suffix 2>/dev/null | tr -d '\r')"
      echo "[avb  ] $(adb -s "$sn" shell getprop ro.boot.verifiedbootstate 2>/dev/null | tr -d '\r')"
      echo "[chip ] $(adb -s "$sn" shell getprop ro.board.platform 2>/dev/null | tr -d '\r')"
      echo "== by-name =="
      adb -s "$sn" shell 'ls -l /dev/block/by-name/ 2>/dev/null' | head -80
    else
      echo "[warn] 状态=$st（unauthorized 时在手机上点允许 USB 调试）"
    fi
  else
    echo "[none] adb 无设备"
  fi
else
  echo "[skip] adb 未安装"
fi

say ""
say "== fastboot =="
if has fastboot; then
  fb=$(fastboot devices 2>/dev/null | sed '/^\s*$/d')
  if [ -n "$fb" ]; then
    echo "$fb"
    fastboot getvar current-slot 2>&1 | head -2
    fastboot getvar unlocked 2>&1 | head -2
  else
    echo "[none] fastboot 无设备"
  fi
else
  echo "[skip] fastboot 未安装"
fi

say ""
say "== edl / 9008 =="
if has lsusb; then
  lsusb 2>/dev/null | grep -iE '05c6:9008|0e8d|qualcomm|mediatek' || echo "[none] 未见 9008/MTK"
else
  echo "[skip] lsusb 未安装"
fi
say ""
say "devinfo=done"
