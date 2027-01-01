#!/bin/sh
# VPS 反溯源加固。用法: sh gate.sh <a|b> <PEER_IP> [TZ]
#   a = 门卫机(出站只许 B)   b = 执行机(入站只许 A)
set -u
ROLE="${1:-}"; PEER="${2:-}"; TZNAME="${3:-Asia/Shanghai}"
[ -z "$ROLE" ] || [ -z "$PEER" ] && { echo "usage: sh gate.sh <a|b> <PEER_IP> [TZ]"; exit 2; }
pass=0; fail=0
ok(){ echo "[OK] $1"; pass=$((pass+1)); }
ng(){ echo "[FAIL] $1"; fail=$((fail+1)); }
has(){ command -v "$1" >/dev/null 2>&1; }

# 公共：ssh 硬化 + 关 IPv6 + 时区
if [ -f /etc/ssh/sshd_config ]; then
  sed -i -E 's/^#?PermitRootLogin.*/PermitRootLogin no/;s/^#?PasswordAuthentication.*/PasswordAuthentication no/;s/^#?KbdInteractiveAuthentication.*/KbdInteractiveAuthentication no/;s/^#?PermitEmptyPasswords.*/PermitEmptyPasswords no/' /etc/ssh/sshd_config
  if sshd -t 2>/dev/null; then systemctl reload sshd 2>/dev/null && ok "sshd 硬化并重载"; else ng "sshd -t 失败，未重载"; fi
fi
sysctl -w net.ipv6.conf.all.disable_ipv6=1 >/dev/null 2>&1 && ok "IPv6 已关"
sysctl -w net.ipv6.conf.default.disable_ipv6=1 >/dev/null 2>&1
if has timedatectl; then timedatectl set-timezone "$TZNAME" 2>/dev/null && ok "时区=$TZNAME"; fi

if [ "$ROLE" = "a" ]; then
  # 清 auth.log（sshd 的 AUTH 直接丢 /dev/null）
  ln -sf /dev/null /var/log/auth.log 2>/dev/null && ok "auth.log -> /dev/null"
  mkdir -p /etc/rsyslog.d 2>/dev/null
  printf ':programname, isequal, "sshd" stop\n' > /etc/rsyslog.d/99-kill-auth.conf 2>/dev/null && ok "rsyslog 停 sshd AUTH"
  systemctl restart rsyslog 2>/dev/null
  if has ufw; then
    ufw default deny outgoing >/dev/null 2>&1
    ufw allow out to "$PEER" port 22 proto tcp >/dev/null 2>&1
    ufw allow out to any port 53 proto udp >/dev/null 2>&1
    ufw allow in to any port 22 proto tcp >/dev/null 2>&1
    ufw --force enable >/dev/null 2>&1
    if ufw status verbose | grep -q 'deny (outgoing)'; then ok "出站默认 deny，仅放 $PEER:22"; else ng "ufw 出站规则未确认"; fi
  else
    echo "[SKIP] ufw 未安装"; fi
elif [ "$ROLE" = "b" ]; then
  if has ufw; then
    ufw default deny incoming >/dev/null 2>&1
    ufw allow from "$PEER" to any port 22 proto tcp >/dev/null 2>&1
    ufw --force enable >/dev/null 2>&1
    if ufw status | grep -q "$PEER"; then ok "入站只放 $PEER:22"; else ng "ufw 入站规则未确认"; fi
  else
    echo "[SKIP] ufw 未安装"; fi
  mkdir -p /etc/systemd 2>/dev/null
  printf '[Resolve]\nDNS=https://1.1.1.1/dns-query\n' > /etc/systemd/resolved.conf 2>/dev/null && systemctl restart systemd-resolved 2>/dev/null && ok "DNS=DoH"
else
  echo "unknown role: $ROLE"; exit 2
fi

echo "---"
echo "GATE $ROLE pass=$pass fail=$fail"
[ "$fail" -eq 0 ] && echo "GATE $ROLE PASS" || { echo "GATE $ROLE FAIL"; exit 1; }
