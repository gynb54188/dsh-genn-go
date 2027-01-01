#!/bin/sh
# 出口与泄漏自检。用法: sh leakcheck.sh [期望出口IP]
set -u
EXPECT="${1:-}"
pass=0; fail=0
ok(){ echo "[OK] $1"; pass=$((pass+1)); }
ng(){ echo "[FAIL] $1"; fail=$((fail+1)); }

get(){ curl -s -m6 "$1" 2>/dev/null; }
i1=$(get https://ifconfig.me)
i2=$(get https://api.ipify.org)
i3=$(get https://ipinfo.io/ip)

echo "exit: ${i1:-?} / ${i2:-?} / ${i3:-?}"
if [ -n "$i1" ] && [ "$i1" = "$i2" ] && [ "$i2" = "$i3" ]; then ok "三源一致=$i1"; else ng "三源不一致(链路分流/劫持)"; fi
if [ -n "$EXPECT" ]; then
  [ "$i1" = "$EXPECT" ] && ok "出口=$EXPECT" || ng "出口不是期望值($EXPECT)"
fi

# IPv6 是否直连
v6=$(curl -6 -s -m5 https://api64.ipify.org 2>/dev/null)
[ -z "$v6" ] && ok "IPv6 无回显" || ng "IPv6 有回显($v6) -> sysctl disable_ipv6=1"

# 时区
tz=""
if command -v timedatectl >/dev/null 2>&1; then
  tz=$(timedatectl 2>/dev/null | sed -n 's/.*Time zone: \([^ ]*\).*/\1/p')
fi
[ -z "$tz" ] && [ -r /etc/timezone ] && tz=$(cat /etc/timezone 2>/dev/null)
[ -z "$tz" ] && tz=$(date +%Z 2>/dev/null)
[ -n "$tz" ] && ok "时区=$tz" || ng "时区未取到" 

# 代理变量
if env | grep -Ei '^(ALL|HTTPS|HTTP)_PROXY=' | grep -q 'socks5h://'; then ok "代理变量含 socks5h"; else
  if env | grep -qiE '^(ALL|HTTPS|HTTP)_PROXY='; then ng "代理变量用了 socks5:// 本地解析 -> 改 socks5h://"; else echo "[INFO] 未设代理变量（直连 ssh/ProxyJump 场景可忽略）"; fi
fi

# DNS 解析器
if [ -r /etc/resolv.conf ]; then
  ns=$(grep -m1 nameserver /etc/resolv.conf | awk '{print $2}')
  echo "[INFO] DNS resolver=$ns"
fi

echo "---"
echo "leak=$pass/$((pass+fail))"
if [ "$fail" -eq 0 ]; then echo "leakcheck=PASS"; exit 0; else echo "leakcheck=FAIL"; exit 1; fi
