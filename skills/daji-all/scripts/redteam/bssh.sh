#!/bin/sh
# 强制在 B 上执行（本机不装工具）。用法: sh bssh.sh 'nmap -sT -Pn {{TARGET}}'
set -u
[ $# -eq 0 ] && { echo "usage: sh bssh.sh 'command'"; exit 2; }
exec ssh -o BatchMode=yes -o ConnectTimeout=10 b "$*"
