#!/bin/sh
# dbsnap.sh — 对指定包 databases 目录做只读快照 + schema 导出
# 用法: ./dbsnap.sh <pkg> [outdir]
# 判据: outdir/schema.sql 非空且包含 CREATE TABLE

set -u
PKG="${1:-}"
OUT="${2:-/sdcard/dbsnap}"

if [ -z "$PKG" ]; then
  echo "usage: $0 <package> [outdir]" >&2
  exit 2
fi

TS=$(date +%Y%m%d_%H%M%S)
DIR="$OUT/${PKG}_$TS"
TMP="/data/local/tmp/dbsnap_$TS"

echo "[1/5] 列出 databases"
adb shell "su -c 'ls -la /data/data/$PKG/databases/'" 2>/dev/null | tr -d '\r' | tee -a "$DIR.ls" 
adb shell "su -c 'ls -la /data/data/$PKG/databases/'" >/dev/null 2>&1
LIST=$(adb shell "su -c 'ls /data/data/$PKG/databases/'" 2>/dev/null | tr -d '\r')
if [ -z "$LIST" ]; then
  echo "ERR: 无法列出 databases（包名错误或无 root）" >&2
  echo "  验证: adb shell \"su -c 'ls /data/data/$PKG'\" | head" >&2
  exit 3
fi

echo "[2/5] 拷出三件套（含 -wal/-shm）"
adb shell "su -c 'rm -rf $TMP; mkdir -p $TMP; cp /data/data/$PKG/databases/* $TMP/ 2>/dev/null; chmod -R 777 $TMP'"
adb shell "mkdir -p $DIR" >/dev/null 2>&1
adb pull "$TMP" "$DIR/" >/dev/null 2>&1
adb shell "chmod -R 777 $DIR" >/dev/null 2>&1

echo "[3/5] 枚举库文件"
DBCOUNT=0
for f in $(adb shell "su -c 'ls $TMP'" 2>/dev/null | tr -d '\r'); do
  case "$f" in
    *.db|*.sqlite|*.sqlite3) DBCOUNT=$((DBCOUNT+1)); echo "  db: $f" ;;
  esac
done
echo "  total_db=$DBCOUNT"

echo "[4/5] schema 导出（本地 sqlite3）"
: > /tmp/schema_all.sql
for f in $(adb shell "su -c 'ls $TMP'" 2>/dev/null | tr -d '\r'); do
  case "$f" in
    *.db|*.sqlite|*.sqlite3)
      LOCAL="$DIR/dbsnap_$TS/$f"
      [ -f "$LOCAL" ] || LOCAL="$DIR/$f"
      if command -v sqlite3 >/dev/null 2>&1 && [ -f "$LOCAL" ]; then
        echo "-- ===== $f =====" >> /tmp/schema_all.sql
        sqlite3 "file:$LOCAL?mode=ro" ".schema" >> /tmp/schema_all.sql 2>/dev/null
        sqlite3 "file:$LOCAL?mode=ro" "PRAGMA journal_mode;" 2>/dev/null \
          | sed "s/^/-- journal_mode($f): /" >> /tmp/schema_all.sql
      fi
      ;;
  esac
done
cp /tmp/schema_all.sql "$DIR/schema_all.sql" 2>/dev/null || true

echo "[5/5] 结果"
if grep -q 'CREATE TABLE' "$DIR/schema_all.sql" 2>/dev/null; then
  echo "SCHEMA_OK $DIR/schema_all.sql"
  grep -c 'CREATE TABLE' "$DIR/schema_all.sql" | sed 's/^/  tables=/'
else
  echo "WARN: schema 为空 — 库可能加密或本地无 sqlite3" >&2
  echo "  处置: xxd -l 16 <db> 看头部是否 'SQLite format 3'" >&2
  echo "  处置: 设备端执行 adb shell \"su -c 'sqlite3 /data/data/$PKG/databases/{{db}} .schema'\"" >&2
  exit 4
fi
