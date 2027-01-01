#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_ja3.py —— 真实 ClientHello 抓取、逐字段偏移、JA3 可分性

对应 references/05-network-and-fingerprint.md §4.1-§4.2。

做法：本机 127.0.0.1 起监听，用不同 SSLContext 各连一次，抓服务端收到的
ClientHello 原始字节，按偏移解析并计算 JA3。全程不出网、不依赖 scapy/tshark。

用法：
  python3 v_ja3.py          # 三个客户端，打印偏移表 + JA3
  python3 v_ja3.py --raw    # 附 ClientHello 十六进制
"""
import hashlib
import socket
import ssl
import sys
import threading

GREASE = {0x0A0A, 0x1A1A, 0x2A2A, 0x3A3A, 0x4A4A, 0x5A5A, 0x6A6A, 0x7A7A,
          0x8A8A, 0x9A9A, 0xAAAA, 0xBABA, 0xCACA, 0xDADA, 0xEAEA, 0xFAFA}

CT_NAMES = {0x16: "handshake", 0x14: "change_cipher_spec", 0x17: "application_data"}
HS_NAMES = {0x01: "ClientHello", 0x02: "ServerHello"}


def recv_client_hello(sock_out, box):
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    box["port"] = srv.getsockname()[1]
    box["ready"].set()
    try:
        conn, _ = srv.accept()
        conn.settimeout(2.0)
        data = b""
        while len(data) < 5 or len(data) < 5 + int.from_bytes(data[3:5], "big"):
            chunk = conn.recv(4096)
            if not chunk:
                break
            data += chunk
        box["data"] = data
        conn.close()
    except Exception as e:          # noqa: BLE001
        box["err"] = repr(e)
    finally:
        srv.close()


def make_ctx(kind: str) -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    if kind == "python-default":                       # Python/OpenSSL 默认
        pass
    elif kind == "python-tls12-pinned":              # 固定 TLS1.2 + 2 个 cipher
        ctx.maximum_version = ssl.TLSVersion.TLSv1_2
        ctx.set_ciphers("ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384")
    elif kind == "python-curve-x25519":                 # 只改 supported_groups
        ctx.set_ecdh_curve("X25519")
    elif kind == "python-curve-p256":
        ctx.set_ecdh_curve("prime256v1")
    return ctx


def parse_client_hello(data: bytes):
    """返回 (fields, layout)。layout 里每项是 (名称, 偏移, 长度, 说明)。"""
    L = []
    L.append(("TLS record: ContentType", 0, 1, "0x16 = handshake"))
    L.append(("TLS record: version", 1, 2, "通常 0x0301（兼容值，不代表真版本）"))
    L.append(("TLS record: length", 3, 2, "后续 handshake 字节数"))
    L.append(("Handshake: type", 5, 1, "0x01 = ClientHello"))
    L.append(("Handshake: length", 6, 3, "24 位大端"))
    L.append(("client_version", 9, 2, "TLS1.3 里仍是 0x0303"))
    L.append(("random", 11, 32, "前 4 字节常是时间戳（老实现）"))
    p = 43
    sid_len = data[p]
    L.append(("session_id_len", p, 1, "0 表示新会话"))
    p += 1
    L.append(("session_id", p, sid_len, ""))
    p += sid_len
    cs_len = int.from_bytes(data[p:p + 2], "big")
    L.append(("cipher_suites_len", p, 2, "字节数，/2 = 个数"))
    p += 2
    ciphers = [int.from_bytes(data[p + i:p + i + 2], "big") for i in range(0, cs_len, 2)]
    L.append(("cipher_suites", p, cs_len, "%d 个 2 字节套件" % len(ciphers)))
    p += cs_len
    comp_len = data[p]
    L.append(("compression_len", p, 1, "通常 1，值 0x00 = null"))
    p += 1 + comp_len
    ext_len = int.from_bytes(data[p:p + 2], "big")
    L.append(("extensions_len", p, 2, ""))
    p += 2
    end = p + ext_len
    exts, groups, points = [], [], []
    while p + 4 <= end:
        etype = int.from_bytes(data[p:p + 2], "big")
        elen = int.from_bytes(data[p + 2:p + 4], "big")
        body = data[p + 4:p + 4 + elen]
        exts.append(etype)
        if etype == 10 and len(body) >= 2:              # supported_groups
            gl = int.from_bytes(body[0:2], "big")
            groups = [int.from_bytes(body[2 + i:4 + i], "big") for i in range(0, gl, 2)]
        if etype == 11 and len(body) >= 1:              # ec_point_formats
            pl = body[0]
            points = list(body[1:1 + pl])
        p += 4 + elen
    fields = {"version": int.from_bytes(data[9:11], "big"), "ciphers": ciphers,
              "extensions": exts, "groups": groups, "points": points}
    return fields, L


def ja3_of(f: dict) -> str:
    c = [x for x in f["ciphers"] if x not in GREASE]
    e = [x for x in f["extensions"] if x not in GREASE]
    g = [x for x in f["groups"] if x not in GREASE]
    p = [x for x in f["points"] if x not in GREASE]
    raw = "%d,%s,%s,%s,%s" % (f["version"],
                              "-".join(map(str, c)), "-".join(map(str, e)),
                              "-".join(map(str, g)), "-".join(map(str, p)))
    return raw, hashlib.md5(raw.encode()).hexdigest()


def grab(kind: str):
    box = {"ready": threading.Event()}
    t = threading.Thread(target=recv_client_hello, args=(None, box), daemon=True)
    t.start()
    box["ready"].wait(3)
    ctx = make_ctx(kind)
    try:
        with socket.create_connection(("127.0.0.1", box["port"]), timeout=3) as s:
            with ctx.wrap_socket(s, server_hostname="localhost"):
                pass
    except Exception:                                 # noqa: BLE001  服务端不完成握手，正常
        pass
    t.join(3)
    return box.get("data", b"")


def main(argv):
    show_raw = "--raw" in argv
    rows = []
    print("== E18 抓 ClientHello（本机回环，不出网）==")
    for kind in ("python-default", "python-tls12-pinned", "python-curve-p256"):
        data = grab(kind)
        if not data:
            print("%-24s 抓取失败" % kind)
            continue
        f, layout = parse_client_hello(data)
        raw, h = ja3_of(f)
        rows.append((kind, f, raw, h, len(data)))
        print("%-24s 记录 %3d 字节 | ver=0x%04x | ciphers=%-2d | exts=%-2d | groups=%-2d | ja3=%s"
              % (kind, len(data), f["version"], len(f["ciphers"]),
                 len(f["extensions"]), len(f["groups"]), h))
        if show_raw:
            print("  " + data[:64].hex())

    if rows:
        f0, layout0 = parse_client_hello(grab("python-default") or b"\x00" * 100)
        print("\n== ClientHello 逐字段偏移（0-based，可直接照着写解析器）==")
        print("  %-32s %-7s %-6s %s" % ("field", "offset", "len", "note"))
        print("  " + "-" * 88)
        for name, off, ln, note in layout0:
            if name in ("cipher_suites", "session_id"):
                print("  %-32s 0x%04x  %-6d %s" % (name, off, ln, note))
            else:
                print("  %-32s 0x%04x  %-6s %s" % (name, off, ln, note))

        print("\n== JA3 原文（version,ciphers,extensions,groups,point_formats）==")
        for kind, f, raw, h, n in rows:
            print("  %-24s %s" % (kind, raw[:120] + ("…" if len(raw) > 120 else "")))

        print("\n== 可分性结论 ==")
        hs = {h for *_, h, _ in [(r[0], r[1], r[2], r[3], r[4]) for r in rows]}
        print("  不同 JA3 个数 = %d / 客户端个数 = %d" % (len(hs), len(rows)))
        print("  注意：raw 字符串前缀相同不代表指纹相同（cipher 数/长度一致时尤其明显）——")
        print("        肉眼比对一定误判，必须比 md5 或按逗号分段 diff。")

        print("\n== GREASE 检测（本机 OpenSSL 不发 GREASE，浏览器/Chrome 会发）==")
        f = rows[0][1]
        g_c = [x for x in f["ciphers"] if x in GREASE]
        g_e = [x for x in f["extensions"] if x in GREASE]
        print("  ciphers 中 GREASE: %s | extensions 中 GREASE: %s"
              % (["0x%04x" % x for x in g_c] or "无", ["0x%04x" % x for x in g_e] or "无"))
        print("  说明：GREASE 值为 0x?a?a 共 16 个（0x0a0a..0xfafa），每连接随机选，")
        print("        不剔除则同一客户端每次指纹都不同。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
