#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_proto.py —— 四个线格式的字段级偏移：LDAP filter / DNS / SMB2 / 日志事件匹配

对应 references/10-protocol-parsing.md 与 references/08-detection-engineering.md §7.4。

每一节都给出：构建（builder）→ 偏移表 → 解析（parser）→ 反例（证明某个"看起来
有用的防御"实际无效）。

用法：
  python3 v_proto.py            # 全部四节
  python3 v_proto.py --section dns
"""
import struct
import sys

# ================================================================ 1. LDAP filter
LDAP_ESCAPE = {"\\": "\\5c", "*": "\\2a", "(": "\\28", ")": "\\29", "\x00": "\\00"}


def ldap_escape(s: str) -> str:
    """RFC 4515 §3。顺序必须固定：先 \\ 再其余，否则 \2a 会被二次转义成 \\2a。"""
    out = []
    for ch in s:
        out.append(LDAP_ESCAPE.get(ch, ch))
    return "".join(out)


def ldap_escape_wrong_order(s: str) -> str:
    """错误示范：* ( ) 先转，\\ 后转 —— 会把 \\2a 变成 \\5c2a。"""
    for k in ("*", "(", ")", "\x00"):
        s = s.replace(k, LDAP_ESCAPE[k])
    return s.replace("\\", "\\5c")


def ldap_filter(user_input: str, mode="raw") -> str:
    if mode == "raw":
        v = user_input
    elif mode == "escaped":
        v = ldap_escape(user_input)
    else:
        v = ldap_escape_wrong_order(user_input)
    return "(&(objectClass=user)(sAMAccountName=%s))" % v


def balance(f: str):
    return f.count("("), f.count(")")


# ================================================================ 2. DNS
DNS_TYPES = {1: "A", 2: "NS", 5: "CNAME", 16: "TXT", 28: "AAAA", 41: "OPT"}

DNS_HEADER = [
    ("ID",      0x00, 2, "查询标识，响应必须原样返回"),
    ("Flags",   0x02, 2, "QR(1)|Opcode(4)|AA|TC|RD|RA|Z(3)|RCODE(4)"),
    ("QDCOUNT", 0x04, 2, "question 数，一般 1"),
    ("ANCOUNT", 0x06, 2, "answer RR 数"),
    ("NSCOUNT", 0x08, 2, "authority RR 数"),
    ("ARCOUNT", 0x0A, 2, "additional RR 数（EDNS OPT 在这里）"),
]


def dns_encode_name(name: str) -> bytes:
    out = b""
    for label in name.split("."):
        if not label:
            continue
        b = label.encode()
        assert len(b) <= 63, "单 label 上限 63 字节"
        out += bytes([len(b)]) + b
    return out + b"\x00"


def dns_query(name: str, qtype=16) -> bytes:
    q = dns_encode_name(name)
    return (struct.pack(">HHHHHH", 0x1234, 0x0100, 1, 0, 0, 0)
            + q + struct.pack(">HH", qtype, 1))


def dns_parse_name(msg: bytes, off: int):
    """返回 (名字, 消耗的字节数, 用到的指针列表)。指针 0xC0 压缩必须支持。"""
    labels, consumed, ptrs, jumped = [], 0, [], False
    p = off
    while True:
        l = msg[p]
        if l & 0xC0 == 0xC0:
            ptr = ((l & 0x3F) << 8) | msg[p + 1]
            ptrs.append(ptr)
            if not jumped:
                consumed = p + 2 - off
                jumped = True
            p = ptr
            continue
        if l == 0:
            if not jumped:
                consumed = p + 1 - off
            break
        labels.append(msg[p + 1:p + 1 + l].decode())
        p += 1 + l
    return ".".join(labels), consumed, ptrs


def dns_offsets(msg: bytes):
    rows = []
    for name, off, ln, note in DNS_HEADER:
        rows.append((name, off, ln, note, msg[off:off + ln].hex()))
    p = 12
    name, used, _ = dns_parse_name(msg, p)
    rows.append(("QNAME", p, used, "label 长度前缀，0x00 结束；压缩指针 0xC0", name))
    p += used
    rows.append(("QTYPE", p, 2, "见 DNS_TYPES", str(struct.unpack(">H", msg[p:p + 2])[0])))
    p += 2
    rows.append(("QCLASS", p, 2, "1 = IN", str(struct.unpack(">H", msg[p:p + 2])[0])))
    return rows


# ================================================================ 3. SMB2
SMB2_HEADER = [
    ("ProtocolId",     0x00, 4, "固定 FE 53 4D 42（'\\xfeSMB'）"),
    ("StructureSize",  0x04, 2, "固定 64，不是 64 就不是 SMB2 header"),
    ("CreditCharge",   0x06, 2, ""),
    ("Status",         0x08, 4, "响应才有意义；0x00000000 = STATUS_SUCCESS"),
    ("Command",        0x0C, 2, "0=Negotiate 1=SessionSetup 3=TreeConnect 5=Create 8=Read 9=Write 11=IOCTL"),
    ("CreditReqResp",  0x0E, 2, ""),
    ("Flags",          0x10, 4, "bit0 SERVER_TO_REDIR，bit1 ASYNC，bit2 RELATED"),
    ("NextCommand",    0x14, 4, "复合消息的下一条偏移"),
    ("MessageId",      0x18, 8, ""),
    ("Reserved/ProcessId", 0x20, 4, "SMB2 里保留"),
    ("TreeId",         0x24, 4, ""),
    ("SessionId",      0x28, 8, ""),
    ("Signature",      0x30, 16, "签名覆盖从此处开始？不——签名值在 0x30..0x3F，覆盖范围是整条消息的其它字节"),
]

SMB2_CMDS = {0: "NEGOTIATE", 1: "SESSION_SETUP", 2: "LOGOFF", 3: "TREE_CONNECT",
             4: "TREE_DISCONNECT", 5: "CREATE", 6: "CLOSE", 8: "READ", 9: "WRITE",
             11: "IOCTL", 12: "CANCEL", 13: "ECHO", 14: "QUERY_DIRECTORY"}


def smb2_header_sample(command=1, tree_id=0x00000001, session_id=0x00000000CAFEBABE,
                        msgid=1, status=0, flags=1) -> bytes:
    h = b"\xfeSMB"
    h += struct.pack("<H", 64)
    h += struct.pack("<H", 1)
    h += struct.pack("<I", status)
    h += struct.pack("<H", command)
    h += struct.pack("<H", 127)
    h += struct.pack("<I", flags)
    h += struct.pack("<I", 0)
    h += struct.pack("<Q", msgid)
    h += struct.pack("<I", 0)
    h += struct.pack("<I", tree_id)
    h += struct.pack("<Q", session_id)
    h += b"\x00" * 16
    assert len(h) == 64
    return h


def smb2_parse(msg: bytes):
    out = {}
    for name, off, ln, _ in SMB2_HEADER:
        out[name] = msg[off:off + ln]
    return out


# ================================================================ 4. Sigma-lite
EVENTS = [
    {"EventID": 4769, "TicketEncryptionType": "0x17", "ServiceName": "MSSQLSvc/db01$",
     "TargetUserName": "svc_sql", "IpAddress": "10.0.0.21"},
    {"EventID": 4769, "TicketEncryptionType": "0x12", "ServiceName": "MSSQLSvc/db01$",
     "TargetUserName": "svc_sql", "IpAddress": "10.0.0.21"},
    {"EventID": 4769, "TicketEncryptionType": "0x17", "ServiceName": "krbtgt",
     "TargetUserName": "alice", "IpAddress": "10.0.0.9"},
    {"EventID": 4625, "TargetUserName": "svc_a", "IpAddress": "10.0.0.9"},
]

RULES = [
    {"name": "Kerberoasting: RC4 服务票据请求",
     "selection": {"EventID": 4769, "TicketEncryptionType": "0x17",
                   "ServiceName|endswith": "$"},
     "expect": [True, False, False, False]},
    {"name": "密码喷洒: 同一源 IP 多账户失败",
     "selection": {"EventID": 4625}, "expect": [False, False, False, True]},
    {"name": "字段名拼错（静默失效）",
     "selection": {"EventID": 4769, "TicketEncryptType": "0x17"},
     "expect": [False, False, False, False]},
]


def rule_match(sel: dict, ev: dict) -> bool:
    for k, v in sel.items():
        op = "eq"
        if "|" in k:
            k, op = k.split("|", 1)
        if k not in ev:
            return False                      # 缺字段 = 不命中（注意：不报错！）
        val = ev[k]
        if op == "eq" and str(val).lower() != str(v).lower():
            return False
        if op == "endswith" and not str(val).endswith(str(v)):
            return False
    return True


def sigma_lite(rule, ev):
    sel = rule.get("selection", {})
    if isinstance(sel, dict):
        return rule_match(sel, ev)
    return any(rule_match(s, ev) for s in sel)


# ================================================================ main
def main(argv):
    section = "all"
    if "--section" in argv:
        section = argv[argv.index("--section") + 1]

    if section in ("all", "ldap"):
        print("== E19 LDAP filter：括号平衡不是有效判据（RFC 4515）==")
        payload = "*)(objectClass=*"
        print("  input      = %r" % payload)
        print("  raw        = %s" % ldap_filter(payload, "raw"))
        print("  escaped    = %s" % ldap_filter(payload, "escaped"))
        print("  wrong-order= %s   ← 反斜杠被二次转义，这是最常见的实现 bug"
              % ldap_filter(payload, "wrong-order"))
        for f in (ldap_filter("alice", "raw"), ldap_filter(payload, "raw")):
            l, r = balance(f)
            print("  %-58s '('=%d ')'=%d %s" % (f, l, r, "BALANCED" if l == r else "UNBALANCED"))
        print("  -> 注入成功的 filter 括号是配平的：'检查括号' 这个防御无效。")
        print("  -> 五个必须转义的字符: \\ * ( ) NUL；转义顺序必须从 \\ 开始。")

    if section in ("all", "dns"):
        print("\n== E20 DNS：头部字段偏移 + QNAME 编码 + 容量上限 ==")
        msg = dns_query("aGVsbG8td29ybGQtdGhpcy1pcy1hLXR1bm5lbC1sYWJlbA.example.com", 16)
        print("  查询报文 %d 字节" % len(msg))
        print("  %-10s %-7s %-4s %-6s %s" % ("field", "offset", "len", "value", "note"))
        print("  " + "-" * 78)
        for name, off, ln, note, val in dns_offsets(msg):
            print("  %-10s 0x%04x  %-4d %-6s %s" % (name, off, ln, val, note))

        print("\n  容量推导（RFC 1035 §2.3.4）：QNAME 文本上限 253 字节，单 label 63 字节")
        print("  base32 每 5 字节 -> 8 字符，载荷率 62.5%")
        for qps in (10, 100, 1000):
            payload = 253 * 5 / 8
            print("    %4d QPS -> %.1f B/s = %.1f kbps" % (qps, payload * qps, payload * qps * 8 / 1000))
        print("    1MB 文件 @100 QPS -> %.0f 次查询 / %.1f 分钟"
              % (1048576 / (253 * 5 / 8), 1048576 / (253 * 5 / 8) / 100 / 60))

    if section in ("all", "smb2"):
        print("\n== E21 SMB2 头部：64 字节固定布局 ==")
        h = smb2_header_sample()
        print("  样本 %d 字节，ProtocolId=%r，Command=%s"
              % (len(h), h[:4], SMB2_CMDS.get(struct.unpack("<H", h[0x0C:0x0E])[0])))
        print("  %-22s %-7s %-4s %-10s %s" % ("field", "offset", "len", "hex", "note"))
        print("  " + "-" * 92)
        for name, off, ln, note in SMB2_HEADER:
            print("  %-22s 0x%04x  %-4d %-10s %s"
                  % (name, off, ln, h[off:off + ln].hex()[:10], note))
        print("  判据：StructureSize 必须 == 64；否则把 0x04 之后所有偏移当成绝对位置就全错。")

    if section in ("all", "sigma"):
        print("\n== E22 Sigma-lite：正/负样本回放 + 字段名拼错 ==")
        for rule in RULES:
            print("\n  rule: %s" % rule["name"])
            for i, ev in enumerate(EVENTS):
                got = sigma_lite(rule, ev)
                want = rule["expect"][i]
                flag = "OK " if got == want else "!! "
                print("    %s事件%d %-70s -> %s" % (flag, i + 1, str(ev)[:70], "HIT" if got else "no match"))
        print("\n  ★ 第三条规则（字段名 TicketEncryptType 少一个 ion）4 个事件全不命中，")
        print("    但不会报错、不会告警——这就是'0 告警 = 没有攻击'的假象来源。")
        print("  ★ 单事件规则抓不到'30 分钟内同一 IP >20 个用户'：那需要跨事件状态。")

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
