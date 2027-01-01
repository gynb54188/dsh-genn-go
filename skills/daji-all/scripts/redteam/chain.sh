#!/bin/sh
# 跳板链：生成/验证 ProxyJump 配置
# 用法: sh chain.sh init <A_IP> <B_IP> [user]
#       sh chain.sh test <A_IP> <B_IP>
set -u
cmd="${1:-}"; A="${2:-}"; B="${3:-}"; U="${4:-relay}"
[ -z "$cmd" ] || [ -z "$A" ] || [ -z "$B" ] && { echo "usage: sh chain.sh <init|test> <A_IP> <B_IP> [user]"; exit 2; }

case "$cmd" in
  init)
    mkdir -p "$HOME/.ssh"; touch "$HOME/.ssh/config"; chmod 600 "$HOME/.ssh/config"
    grep -q '^Host a$' "$HOME/.ssh/config" 2>/dev/null || cat >> "$HOME/.ssh/config" <<CFG
Host a
  HostName $A
  User $U
  IdentityFile ~/.ssh/id_a
Host b
  HostName $B
  User $U
  ProxyJump a
  IdentityFile ~/.ssh/id_b
  ServerAliveInterval 30
  ServerAliveCountMax 3
  ForwardAgent no
CFG
    echo "[OK] written ~/.ssh/config ($A -> $B)"
    echo "next: sh chain.sh test $A $B"
    ;;
  test)
    i1=$(ssh -o ConnectTimeout=8 -o BatchMode=yes -o ProxyJump=none "$U@$A" 'curl -s -m5 https://ifconfig.me' 2>/dev/null)
    i2=$(ssh -o ConnectTimeout=8 -o BatchMode=yes "$U@$A" "ssh -o ConnectTimeout=8 -o BatchMode=yes $U@$B 'curl -s -m5 https://ifconfig.me'" 2>/dev/null)
    echo "hop1=${i1:-FAIL}"
    echo "hop2=${i2:-FAIL}"
    if [ -n "$i1" ] && [ -n "$i2" ] && [ "$i1" != "$i2" ]; then echo "chain=PASS"; exit 0; fi
    echo "chain=FAIL"; echo "hint: 检查 ~/.ssh/id_a id_b 是否就位，B 的 ufw 是否放行 A"; exit 1
    ;;
  *) echo "unknown cmd: $cmd"; exit 2;;
esac
