#!/bin/sh
# APK 取证（只读）。用法: sh triage.sh <app.apk> [outdir]
set -u
APK="${1:-}"; OUT="${2:-triage_out}"
[ -z "$APK" ] || [ ! -f "$APK" ] && { echo "usage: sh triage.sh <app.apk> [outdir] [apk 不存在: ${APK:-无}]"; exit 2; }
mkdir -p "$OUT"
has(){ command -v "$1" >/dev/null 2>&1; }

echo "== file =="; ls -l "$APK"; (sha256sum "$APK" 2>/dev/null || md5sum "$APK") | tee "$OUT/hash.txt"

echo "== badging =="
if has aapt; then aapt dump badging "$APK" 2>/dev/null | head -15 | tee "$OUT/badging.txt"
else echo "[skip] aapt 未安装"; fi

echo "== perms =="
if has aapt; then aapt dump permissions "$APK" 2>/dev/null | tee "$OUT/perms.txt" | head -30
else echo "[skip] aapt"; fi

echo "== cert =="
if has apksigner; then apksigner verify --print-certs "$APK" 2>&1 | head -8 | tee "$OUT/cert.txt"
else echo "[skip] apksigner 未安装"; fi

echo "== zip =="
unzip -l "$APK" 2>/dev/null | grep -E 'classes.*\.dex|\.so$|assets/' | head -20 | tee "$OUT/zip.txt"

echo "== urls =="
unzip -p "$APK" 2>/dev/null | grep -aoE 'https?://[A-Za-z0-9._/:?=&%-]+' | sort -u | head -30 | tee "$OUT/urls.txt"

echo "== ips =="
unzip -p "$APK" 2>/dev/null | grep -aoE '([0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]{2,5})?' | sort -u | head -20 | tee "$OUT/ips.txt"

echo "== keys =="
unzip -p "$APK" 2>/dev/null | grep -aoE '(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|Bearer [A-Za-z0-9._-]+)' | sort -u | head -10 | tee "$OUT/keys.txt"

echo "== components =="
if has aapt; then aapt dump xmltree "$APK" AndroidManifest.xml 2>/dev/null | grep -E 'A: android:name|android:exported' | head -40 | tee "$OUT/components.txt"
else echo "[skip] aapt"; fi

echo "[done] out=$OUT"
