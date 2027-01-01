#!/usr/bin/env python3
"""curl2req.py — 把抓/嗅到的 curl 命令转成 Python 请求，并支持重放

用法:
  # 1) 只生成代码（把命令放进文件，一行一条也行）
  python3 curl2req.py -f req.sh --emit

  # 2) 直接重放（默认发一次）
  python3 curl2req.py -f req.sh --replay

  # 3) 改字段后重放（卡密换 token、改时间戳）
  python3 curl2req.py -f req.sh --replay --set token=deadbeef --set time=9999999999

  # 4) 指向假服务器
  python3 curl2req.py -f req.sh --replay --host 127.0.0.1:443 --insecure

  # 5) 批量压测（谨慎，只打自己的假服务器）
  python3 curl2req.py -f req.sh --replay --times 5 --sleep 1

输入格式: 任意包含 curl 命令的文本（可从 /tmp/trace.txt 里 grep 出来）
"""
import sys, re, json, argparse, time, shlex

try:
    import requests
except Exception:
    requests = None


def parse_curl(cmd):
    try:
        toks = shlex.split(cmd)
    except ValueError:
        toks = cmd.split()
    if not toks or toks[0] != "curl":
        return None
    req = {"method": None, "url": None, "headers": {}, "data": None, "user": None}
    i = 1
    while i < len(toks):
        t = toks[i]
        if t in ("-X", "--request"):
            req["method"] = toks[i + 1].upper(); i += 2
        elif t in ("-H", "--header"):
            k, _, v = toks[i + 1].partition(":")
            req["headers"][k.strip()] = v.strip(); i += 2
        elif t in ("-d", "--data", "--data-raw", "--data-binary"):
            req["data"] = toks[i + 1]; i += 2
        elif t in ("-F", "--form"):
            req.setdefault("form", []).append(toks[i + 1]); i += 2
        elif t in ("-u", "--user"):
            req["user"] = toks[i + 1]; i += 2
        elif t in ("-b", "--cookie"):
            req["headers"]["Cookie"] = toks[i + 1]; i += 2
        elif t in ("-o", "--output", "-A", "--user-agent", "-e", "--referer", "-w"):
            if t in ("-A", "--user-agent"):
                req["headers"]["User-Agent"] = toks[i + 1]
            elif t in ("-e", "--referer"):
                req["headers"]["Referer"] = toks[i + 1]
            i += 2
        elif t.startswith("-"):
            i += 1
        else:
            if req["url"] is None:
                req["url"] = t
            i += 1
    if not req["url"]:
        return None
    if not req["method"]:
        req["method"] = "POST" if req["data"] else "GET"
    return req


def derive_host(req):
    m = re.match(r"https?://([^/]+)", req["url"])
    return m.group(1) if m else None


def emit_code(req):
    print("import requests\n")
    print(f'url = "{req["url"]}"')
    print(f'method = "{req["method"]}"')
    print(f"headers = {json.dumps(req['headers'], ensure_ascii=False, indent=4)}")
    if req["data"] is not None:
        print(f"data = {req['data']!r}")
    print("r = requests.request(method, url, headers=headers, "
          + ("data=data, " if req["data"] is not None else "")
          + "verify=False, timeout=15)")
    print("print(r.status_code)")
    print("print(r.text)")


def replay(req, args):
    if requests is None:
        sys.exit("[!] 缺少 requests：pip install requests")
    url = req["url"]
    if args.host:
        url = re.sub(r"^https?://[^/]+", f"{args.scheme}://{args.host}", url)
    headers = dict(req["headers"])
    data = req["data"]
    if args.set:
        pairs = {}
        for kv in args.set:
            k, _, v = kv.partition("=")
            pairs[k] = v
        if data and "=" in data:
            parts = data.split("&")
            d = {}
            for p in parts:
                k, _, v = p.partition("=")
                d[k] = v
            d.update(pairs)
            data = "&".join(f"{k}={v}" for k, v in d.items())
        else:
            headers.update(pairs)
    for n in range(args.times):
        try:
            r = requests.request(req["method"], url, headers=headers,
                                 data=data, verify=False, timeout=15,
                                 auth=tuple(req["user"].split(":")) if req["user"] else None)
            print(f"[{n+1}/{args.times}] {r.status_code} {len(r.content)}B")
            print(r.text[:800])
        except Exception as e:
            print(f"[{n+1}] 失败: {e}")
        if n + 1 < args.times:
            time.sleep(args.sleep)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("-f", "--file")
    ap.add_argument("-c", "--cmd")
    ap.add_argument("--emit", action="store_true")
    ap.add_argument("--replay", action="store_true")
    ap.add_argument("--host")
    ap.add_argument("--scheme", default="https")
    ap.add_argument("--set", action="append")
    ap.add_argument("--times", type=int, default=1)
    ap.add_argument("--sleep", type=float, default=1.0)
    a = ap.parse_args()

    txt = a.cmd or (open(a.file, encoding="utf-8", errors="ignore").read() if a.file else "")
    if not txt:
        sys.exit("需要 -f 文件 或 -c 'curl ...'")

    reqs, buf = [], ""
    for line in txt.splitlines():
        if "curl" in line:
            buf = line[line.index("curl"):]
            r = parse_curl(buf)
            if r:
                reqs.append(r)
    if not reqs:
        sys.exit("没解析到 curl 命令")
    print(f"[i] 解析到 {len(reqs)} 条请求")
    for r in reqs:
        print(f"    {r['method']:5s} {r['url']}  host={derive_host(r)}  data={str(r['data'])[:60]}")
    if a.emit or not a.replay:
        for r in reqs:
            print("\n" + "=" * 60)
            emit_code(r)
    if a.replay:
        for r in reqs:
            replay(r, a)


if __name__ == "__main__":
    main()
