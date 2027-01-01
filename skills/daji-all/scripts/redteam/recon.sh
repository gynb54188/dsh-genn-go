#!/system/bin/sh
# 红队侦察一键链。用法: sh recon.sh <target> [outdir]
# 缺工具自动跳过并标记 [SKIP]
T="$1"; OUT="${2:-recon_out}"
[ -z "$T" ] && { echo "usage: sh recon.sh <target> [outdir]"; exit 2; }
mkdir -p "$OUT"
has(){ command -v "$1" >/dev/null 2>&1; }

run(){ name="$1"; shift; if has "$1"; then echo "[+] $name"; "$@" 2>/dev/null; else echo "[SKIP] $name: $1 未安装 → 已记录到 $OUT/missing.txt"; echo "$1" >> "$OUT/missing.txt"; fi; }

[ -f "$OUT/missing.txt" ] && : > "$OUT/missing.txt"

if has subfinder; then subfinder -d "$T" -all -silent -o "$OUT/subs.txt"; else
  curl -s "https://crt.sh/?q=%25.$T&output=json" | tr ',' '\n' | sed -n 's/.*"name_value":"\([^"]*\)".*/\1/p' | sed 's/\\*\.//g' | sort -u > "$OUT/subs.txt"
fi
wc -l "$OUT/subs.txt" 2>/dev/null

if has httpx; then httpx -l "$OUT/subs.txt" -sc -title -tech-detect -mc all -o "$OUT/alive.txt"; else echo "[SKIP] httpx"; echo httpx >> "$OUT/missing.txt"; fi

if has nmap; then nmap -sV -Pn -p 80,443,8080,8443,22,3389,445,5985 --min-rate 500 "$T" -oN "$OUT/ports.txt"; else echo "[SKIP] nmap"; echo nmap >> "$OUT/missing.txt"; fi

if has whatweb; then whatweb -a 3 "http://$T" > "$OUT/fingerprint.txt" 2>/dev/null; else echo "[SKIP] whatweb"; echo whatweb >> "$OUT/missing.txt"; fi

if has gau; then gau "$T" --threads 10 2>/dev/null | sort -u > "$OUT/urls.txt"; else echo "[SKIP] gau"; echo gau >> "$OUT/missing.txt"; fi

echo "[DONE] out=$OUT"
ls -la "$OUT" 2>/dev/null
