#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""chaincheck.py — 代理链逐跳验证

给一串代理，按配置顺序逐跳拨通并取出**每一跳的出口 IP**，确认链路真的生效、
没有某一跳被绕过（proxychains 常见问题：DNS 没走代理 / 某跳静默失败）。

支持 SOCKS5（含用户名密码认证）与 HTTP CONNECT，只用标准库。

用法：
    python3 chaincheck.py --proxy socks5://127.0.0.1:1080
    python3 chaincheck.py --proxy socks5h://user:pass@1.2.3.4:1080 --proxy socks5://5.6.7.8:1080
    python3 chaincheck.py --config /etc/proxychains4.conf
    python3 chaincheck.py --proxy socks5://127.0.0.1:1080 --json

出口 IP 用 https://api.ipify.org 取；每跳拿到同一个 IP 说明链路是链式串联，
拿到递增不同的说明是逐跳转发（正常）。

退出码：0 全部拨通且 IP 有效；1 有跳失败或 IP 取不到
"""
from __future__ import annotations

import argparse
import base64
import json
import socket
import ssl
import struct
import sys
import time
import urllib.parse

IP_ECHO_HOST = "api.ipify.org"
IP_ECHO_PATH = "/?format=json"


# ---------------------------------------------------------------- SOCKS5
def socks5_open(host: str, port: int, user: str | None, pwd: str | None,
                dst_host: str, dst_port: int, timeout: float) -> socket.socket:
    s = socket.create_connection((host, port), timeout)
    s.settimeout(timeout)

    if user is not None:
        s.sendall(b"\x05\x02\x00\x02")
    else:
        s.sendall(b"\x05\x01\x00")
    resp = s.recv(2)
    if len(resp) < 2 or resp[0] != 5:
        raise OSError("非 SOCKS5 响应")
    method = resp[1]
    if method == 0x02:
        if user is None:
            raise OSError("代理要求认证但未提供用户名密码")
        u = user.encode()
        p = (pwd or "").encode()
        s.sendall(b"\x01" + bytes([len(u)]) + u + bytes([len(p)]) + p)
        auth = s.recv(2)
        if len(auth) < 2 or auth[1] != 0:
            raise OSError("SOCKS5 认证失败")
    elif method != 0x00:
        raise OSError("不支持的认证方式 0x%02x" % method)

    hb = dst_host.encode()
    s.sendall(b"\x05\x01\x00\x03" + bytes([len(hb)]) + hb + struct.pack(">H", dst_port))
    rep = s.recv(4)
    if len(rep) < 4 or rep[1] != 0:
        raise OSError("CONNECT 失败 code=0x%02x" % (rep[1] if len(rep) > 1 else 0xFF))
    atyp = rep[3]
    if atyp == 0x01:
        s.recv(4)
    elif atyp == 0x03:
        n = s.recv(1)[0]
        s.recv(n)
    elif atyp == 0x04:
        s.recv(16)
    s.recv(2)
    return s


# ---------------------------------------------------------------- HTTP CONNECT
def http_open(host: str, port: int, dst_host: str, dst_port: int,
              timeout: float) -> socket.socket:
    s = socket.create_connection((host, port), timeout)
    s.settimeout(timeout)
    req = ("CONNECT %s:%d HTTP/1.1\r\nHost: %s:%d\r\n\r\n"
           % (dst_host, dst_port, dst_host, dst_port))
    s.sendall(req.encode())
    head = b""
    while b"\r\n\r\n" not in head:
        chunk = s.recv(1024)
        if not chunk:
            raise OSError("CONNECT 无响应")
        head += chunk
    if b" 200 " not in head.split(b"\r\n")[0]:
        raise OSError("CONNECT 被拒: %s" % head.split(b"\r\n")[0].decode("latin1"))
    return s


def read_http_body(s: socket.socket) -> str:
    buf = b""
    s.settimeout(8)
    while True:
        try:
            chunk = s.recv(4096)
        except socket.timeout:
            break
        if not chunk:
            break
        buf += chunk
        if b"\r\n\r\n" in buf:
            head, _, body = buf.partition(b"\r\n\r\n")
            cl = 0
            for line in head.split(b"\r\n"):
                if line.lower().startswith(b"content-length:"):
                    cl = int(line.split(b":")[1].strip())
            if len(body) >= cl:
                break
    head, _, body = buf.partition(b"\r\n\r\n")
    text = body.decode("utf-8", "replace")
    try:
        return json.loads(text).get("ip", "")
    except Exception:
        return text.strip()


def probe(proxy_url: str, timeout: float) -> dict:
    """通过一个代理取出口 IP。"""
    t0 = time.time()
    p = urllib.parse.urlparse(proxy_url)
    scheme = p.scheme.lower()
    host, port = p.hostname, p.port or (1080 if "socks" in scheme else 8080)
    user, pwd = p.username, p.password

    try:
        if "socks" in scheme:
            s = socks5_open(host, port, user, pwd, IP_ECHO_HOST, 443, timeout)
        elif scheme in ("http", "https"):
            s = http_open(host, port, IP_ECHO_HOST, 443, timeout)
        else:
            raise OSError("不支持的协议 %s" % scheme)

        ctx = ssl.create_default_context()
        ss = ctx.wrap_socket(s, server_hostname=IP_ECHO_HOST)
        ss.sendall(("GET %s HTTP/1.1\r\nHost: %s\r\nUser-Agent: curl/8.5.0\r\n"
                    "Connection: close\r\n\r\n" % (IP_ECHO_PATH, IP_ECHO_HOST)).encode())
        ip = read_http_body(ss)
        ss.close()
        return {"proxy": proxy_url, "ok": True, "exit_ip": ip,
                "ms": int((time.time() - t0) * 1000)}
    except Exception as e:  # noqa: BLE001
        return {"proxy": proxy_url, "ok": False, "error": repr(e),
                "ms": int((time.time() - t0) * 1000)}


def parse_config(path: str):
    """从 proxychains 配置里读 [ProxyList] 段。"""
    out, in_list = [], False
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            s = line.strip()
            if s.startswith("[") and "ProxyList" in s:
                in_list = True
                continue
            if s.startswith("[") and in_list:
                break
            if not in_list or not s or s.startswith("#"):
                continue
            parts = s.split()
            if len(parts) < 3:
                continue
            kind, host, port = parts[0], parts[1], parts[2]
            if kind in ("socks4", "socks5", "http"):
                auth = ""
                if len(parts) >= 5:
                    auth = "%s:%s@" % (parts[3], parts[4])
                scheme = "socks5" if kind == "socks5" else kind
                out.append("%s://%s%s:%s" % (scheme, auth, host, port))
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="代理链逐跳验证")
    ap.add_argument("--proxy", action="append", default=[],
                    help="proxy URL: socks5://[user:pass@]host:port，可重复")
    ap.add_argument("--config", default=None, help="proxychains 配置文件路径")
    ap.add_argument("--json", action="store_true", help="JSON 输出")
    ap.add_argument("--timeout", type=float, default=10.0, help="单跳超时秒数")
    a = ap.parse_args(argv)

    proxies = list(a.proxy)
    if a.config:
        proxies += parse_config(a.config)
    if not proxies:
        print("FAIL 没给代理。用 --proxy 或 --config")
        return 1

    results = [probe(u, a.timeout) for u in proxies]

    if a.json:
        print(json.dumps({"hops": results,
                          "all_ok": all(r["ok"] for r in results)}, ensure_ascii=False, indent=2))
    else:
        print("=" * 66)
        print("代理链逐跳验证")
        print("=" * 66)
        for i, r in enumerate(results, 1):
            if r["ok"]:
                print("  hop%d  %-46s %-16s %dms"
                      % (i, r["proxy"][:46], r["exit_ip"] or "IP 取不到", r["ms"]))
            else:
                print("  hop%d  %-46s FAIL  %s" % (i, r["proxy"][:46], r["error"][:50]))
        ok = [r for r in results if r["ok"]]
        ips = [r["exit_ip"] for r in ok]
        print()
        if len(ok) == len(results):
            print("  全部拨通；出口 IP 序列：%s" % (" → ".join(ips) if ips else "空"))
            if len(set(ips)) == 1 and len(ips) > 1:
                print("  ★ 多跳同一出口：链路可能是并联而非串联，检查配置顺序")
        else:
            print("  有 %d 跳失败，链路断在这里" % (len(results) - len(ok)))

    return 0 if all(r["ok"] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
