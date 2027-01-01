#!/usr/bin/env bash
# triage.sh —— 卡密样本一键取证
# 用法: bash triage.sh <样本> [--full]
set -uo pipefail

F="${1:?用法: bash triage.sh <样本路径>}"
FULL="${2:-}"
[ -f "$F" ] || { echo "[!] 文件不存在: $F"; exit 1; }

hr() { printf '%s\n' "------------------------------------------------------------"; }
sec() { hr; printf '## %s\n' "$1"; hr; }

sec "1. 身份"
ls -l "$F"
file "$F"
printf 'sha256: '; sha256sum "$F" | awk '{print $1}'
printf 'md5   : '; md5sum "$F" | awk '{print $1}'
echo
echo "头部 64 字节:"
xxd -l 64 "$F"

sec "2. 类型分派"
MAGIC=$(xxd -p -l 4 "$F")
case "$MAGIC" in
  7f454c46) echo "[*] ELF 可执行" ; KIND=elf ;;
  2321*)    echo "[*] 脚本 (#!)"  ; KIND=script ;;
  504b0304) echo "[*] ZIP/APK/JAR"; KIND=zip ;;
  6465780a) echo "[*] DEX"        ; KIND=dex ;;
  4d5a*)    echo "[*] PE"         ; KIND=pe ;;
  *)        echo "[?] 未知魔数: $MAGIC"; KIND=unknown ;;
esac

if [ "$KIND" = "script" ]; then
  sec "3. 脚本内容"
  head -80 "$F"
  exit 0
fi

if [ "$KIND" != "elf" ]; then
  sec "3. 容器内容"
  case "$KIND" in
    zip) unzip -l "$F" 2>/dev/null | head -40 ;;
    dex) which jadx >/dev/null && jadx -d /tmp/jadx_out "$F" 2>&1 | tail -5 ;;
    *)   echo "跳过" ;;
  esac
  exit 0
fi

sec "3. ELF 头"
readelf -hW "$F" 2>/dev/null | sed -n '1,20p'

sec "4. 段表（注意 rwx 与体积比）"
readelf -lW "$F" 2>/dev/null | sed -n '1,40p'

sec "5. 区表体积（.text vs .rodata 是关键判读）"
readelf -SW "$F" 2>/dev/null | awk '
  /\[/ {printf "%-20s %10s\n", $2, $6}' | head -40

sec "6. 动态依赖与 RPATH"
readelf -dW "$F" 2>/dev/null | grep -E 'NEEDED|RPATH|RUNPATH|SONAME' || echo "(无)"

sec "7. 是否 strip"
readelf -sW "$F" 2>/dev/null | awk 'END{print "符号行数:", NR}' 

sec "8. init_array 真实地址"
readelf -rW "$F" 2>/dev/null | awk '/RELATIVE/ {print}' | head -20

sec "9. 导入能力分类"
IMPORTS=$(readelf -sW "$F" 2>/dev/null | awk '$7=="UND"{print $8}' | sed 's/@.*//' | sort -u)
echo "-- 网络 --";   echo "$IMPORTS" | grep -E 'socket|connect|send|recv|gethost|getaddr|select|poll' | tr '\n' ' '; echo
echo "-- 进程 --";   echo "$IMPORTS" | grep -E 'fork|exec|pipe|dup2|waitpid|posix_spawn|system' | tr '\n' ' '; echo
echo "-- 动态加载 --"; echo "$IMPORTS" | grep -E 'dlopen|dlsym|dl_iterate|android_dlopen' | tr '\n' ' '; echo
echo "-- 解压/加密 --"; echo "$IMPORTS" | grep -E 'uncompress|inflate|deflate|md5|sha|aes|crypto' | tr '\n' ' '; echo
echo "-- 反调试 --"; echo "$IMPORTS" | grep -E 'ptrace|prctl|personality' | tr '\n' ' '; echo
echo "-- 文件 --";   echo "$IMPORTS" | grep -E '^open|fopen|read|write|fchmod|fsync|rename|unlink' | tr '\n' ' '; echo
echo "-- 属性 --";   echo "$IMPORTS" | grep -E 'system_property|getauxval|__system' | tr '\n' ' '; echo

sec "10. 端点与协议字段"
strings -n 4 "$F" | grep -aoE 'https?://[A-Za-z0-9._~:/?#@!$&*+,;=%-]+' | sort -u | head -30
echo "-- 字段 --"
strings -n 3 "$F" | grep -axE 'code|msg|token|time|use_time|amount|recharge|sign|key|card|kami|expire|auth|nonce|device|ver|vip' | sort -u | tr '\n' ' '; echo

sec "11. 落地路径"
strings -n 4 "$F" | grep -aE '^/(data|sdcard|storage|system|proc|dev|tmp)/' | sort -u | head -30

sec "12. 加密特征"
python3 - "$F" <<'PY'
import sys
d=open(sys.argv[1],'rb').read()
sigs={
 'ChaCha20':b'expand 32-byte k',
 'AES_SBOX':bytes.fromhex('637c777bf26b6fc5'),
 'Base64':b'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
 'SHA256_K':bytes.fromhex('428a2f98d728ae22'),
 'MD5_T':(0xd76aa478).to_bytes(4,'little'),
 'GZIP':b'\x1f\x8b\x08',
 'ZLIB_9C':b'\x78\x9c',
}
for k,v in sigs.items():
    i=d.find(v)
    print(f"{k:10s} {'命中 @ '+hex(i) if i>=0 else '未命中'}")
PY

sec "13. 反调试/反注入痕迹"
strings -n 5 "$F" | grep -aiE 'frida|xposed|magisk|substrate|TracerPid|ptrace|gum-js|27042|27043|/proc/self/(maps|status)|debugger' | sort -u | head -20 || echo "(无)"

if [ "$FULL" = "--full" ]; then
  sec "14. 全量字符串导出"
  OUT="/tmp/$(basename "$F").strings.txt"
  strings -n 4 "$F" > "$OUT"
  echo "已导出: $OUT ($(wc -l < "$OUT") 行)"
fi

hr
echo "[完成] 证据表模板见 assets/report_template.md"
