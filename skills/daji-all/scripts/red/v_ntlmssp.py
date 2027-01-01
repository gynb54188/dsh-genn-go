#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_ntlmssp.py —— NTLMSSP 字段级构造、偏移表、relay 前提、解析器 fuzz

对应 references/10-protocol-parsing.md §9.2-§9.4。
字段布局依据 MS-NLMP 2.2.2.1（NEGOTIATE）/ 2.2.2.2（CHALLENGE）/ 2.2.2.3（AUTHENTICATE）。

用法：
  python3 v_ntlmssp.py             # 构造 + 打印偏移表 + flags 剥离 + fuzz 对照
  python3 v_ntlmssp.py --fuzz 20000
  python3 v_ntlmssp.py --json

退出码：0 正常；2 关键断言失败（偏移表与解析结果不一致）
"""
import json
import random
import struct
import sys

SIG = b"NTLMSSP\x00"

# MS-NLMP 2.2.2.5 NegotiateFlags（本脚本只列会用于判断的位）
FLAGS = {
    0x00000001: "NEGOTIATE_UNICODE",
    0x00000002: "NEGOTIATE_OEM",
    0x00000004: "REQUEST_TARGET",
    0x00000010: "NEGOTIATE_SIGN",
    0x00000020: "NEGOTIATE_SEAL",
    0x00000080: "NEGOTIATE_LM_KEY",
    0x00000200: "NEGOTIATE_NTLM",
    0x00008000: "NEGOTIATE_ALWAYS_SIGN",
    0x00080000: "NEGOTIATE_EXTENDED_SESSIONSECURITY",
    0x00800000: "NEGOTIATE_TARGET_INFO",
    0x02000000: "NEGOTIATE_VERSION",
    0x20000000: "NEGOTIATE_128",
    0x40000000: "NEGOTIATE_KEY_EXCH",
    0x80000000: "NEGOTIATE_56",
}

AV = {0: "MsvAvEOL", 1: "MsvAvNbComputerName", 2: "MsvAvNbDomainName",
      3: "MsvAvDnsComputerName", 4: "MsvAvDnsDomainName", 5: "MsvAvDnsTreeName",
      6: "MsvAvFlags", 7: "MsvAvTimestamp", 8: "MsvAvSingleHost",
      9: "MsvAvTargetName", 10: "MsvAvChannelBindings"}

TYPE1_LAYOUT = [
    ("Signature",          0x00, 8, "固定 'NTLMSSP\\0'，比对时必须整 8 字节"),
    ("MessageType",        0x08, 4, "LE32，值=1"),
    ("NegotiateFlags",     0x0C, 4, "LE32，见 FLAGS"),
    ("DomainNameFields",   0x10, 8, "Len(2) MaxLen(2) BufferOffset(4)"),
    ("WorkstationFields",  0x18, 8, "同上"),
    ("Version",            0x20, 8, "可选；仅当 flags & 0x02000000"),
    ("Payload",            0x28, None, "域名/工作站名字符串，偏移由 Fields 给出"),
]

TYPE2_LAYOUT = [
    ("Signature",           0x00, 8, "'NTLMSSP\\0'"),
    ("MessageType",         0x08, 4, "LE32，值=2"),
    ("TargetNameFields",    0x0C, 8, "Len MaxLen BufferOffset"),
    ("NegotiateFlags",      0x14, 4, "LE32，服务端能力"),
    ("ServerChallenge",     0x18, 8, "8 字节随机，response 绑定它"),
    ("Reserved",            0x20, 8, "必须全 0，非 0 视为异常"),
    ("TargetInfoFields",    0x28, 8, "AV pair 列表的 Len/Offset"),
    ("Version",             0x30, 8, "可选；Win7+ 一般有"),
    ("Payload",             0x38, None, "TargetName 与 TargetInfo 依次排布"),
]

TYPE3_LAYOUT = [
    ("Signature",                     0x00, 8, "'NTLMSSP\\0'"),
    ("MessageType",                   0x08, 4, "LE32，值=3"),
    ("LmChallengeResponseFields",     0x0C, 8, "LM response（现代系统一般为 24 字节固定值）"),
    ("NtChallengeResponseFields",     0x14, 8, "NTLMv2 response"),
    ("DomainNameFields",              0x1C, 8, ""),
    ("UserNameFields",                0x24, 8, ""),
    ("WorkstationFields",             0x2C, 8, ""),
    ("EncryptedRandomSessionKeyFields", 0x34, 8, "KEY_EXCH 时才有"),
    ("NegotiateFlags",                0x3C, 4, ""),
    ("Version",                       0x40, 8, "可选"),
    ("MIC",                           0x48, 16, "可选；有 MIC 时 payload 起点后移 16"),
    ("Payload",                       0x40, None, "无 Version/MIC 时从 0x40 开始"),
]


def secbuf(data: bytes, offset: int) -> bytes:
    return struct.pack("<HHI", len(data), len(data), offset)


def decode_flags(v: int):
    return [name for bit, name in FLAGS.items() if v & bit]


def build_type1(flags=0xE20882B7, domain="", workstation="") -> bytes:
    dom = domain.encode("ascii")
    ws = workstation.encode("ascii")
    base = 0x20 if flags & 0x02000000 else 0x18
    off_dom = base
    off_ws = base + len(dom)
    head = SIG + struct.pack("<I", 1) + struct.pack("<I", flags)
    head += secbuf(dom, off_dom) + secbuf(ws, off_ws)
    if flags & 0x02000000:
        head += b"\x0a\x00\x63\x45\x00\x00\x00\x0f"      # 6.1 build 7601, NTLMSSP_REV_WIN10
    return head + dom + ws


def build_target_info(computer="WS01", domain="CORP", dns="ws01.corp.local",
                      dnsdom="corp.local", ts=b"\x00" * 8) -> bytes:
    def av(i, val):
        return struct.pack("<HH", i, len(val)) + val
    ti = av(1, computer.encode("utf-16-le"))
    ti += av(2, domain.encode("utf-16-le"))
    ti += av(3, dns.encode("utf-16-le"))
    ti += av(4, dnsdom.encode("utf-16-le"))
    ti += av(7, ts)
    ti += av(0, b"")
    return ti


def build_type2(flags=0xE28A8235, challenge=b"\x01\x02\x03\x04\x05\x06\x07\x08",
                target="CORP", target_info=None) -> bytes:
    tn = target.encode("utf-16-le")
    ti = target_info if target_info is not None else build_target_info(domain=target)
    base = 0x38
    off_tn = base
    off_ti = base + len(tn)
    head = SIG + struct.pack("<I", 2)
    head += secbuf(tn, off_tn)
    head += struct.pack("<I", flags)
    head += challenge + b"\x00" * 8
    head += secbuf(ti, off_ti)
    if flags & 0x02000000:
        head += b"\x0a\x00\x63\x45\x00\x00\x00\x0f"
    return head + tn + ti


def build_type3(flags=0xE28A8235, user="alice", domain="CORP", ws="WS01",
                ntresp=b"\x00" * 24, lmresp=b"\x00" * 24) -> bytes:
    u = user.encode("utf-16-le")
    d = domain.encode("utf-16-le")
    w = ws.encode("utf-16-le")
    off = 0x40 if not (flags & 0x02000000) else 0x48
    f_lm = secbuf(lmresp, off); off += len(lmresp)
    f_nt = secbuf(ntresp, off); off += len(ntresp)
    f_d = secbuf(d, off); off += len(d)
    f_u = secbuf(u, off); off += len(u)
    f_w = secbuf(w, off); off += len(w)
    head = SIG + struct.pack("<I", 3) + f_lm + f_nt + f_d + f_u + f_w
    head += secbuf(b"", 0)                    # EncryptedRandomSessionKey（未交换）
    head += struct.pack("<I", flags)
    if flags & 0x02000000:
        head += b"\x0a\x00\x63\x45\x00\x00\x00\x0f"
    return head + lmresp + ntresp + d + u + w


# ---------------------------------------------------------------- 解析器
class ParseError(Exception):
    pass


def _secbuf(msg: bytes, off: int):
    ln, mx, bo = struct.unpack("<HHI", msg[off:off + 8])
    return ln, mx, bo


def parse_strict(msg: bytes, expect_type=None) -> dict:
    """按 §9.4 的 6 步顺序校验；任何一步不满足就抛 ParseError。

    与"朴素解析器"的差别就在第 3/4 步：
      - Len 与 MaxLen 必须相等（MS-NLMP 要求）
      - BufferOffset + Len <= len(msg)
      - 指针型字段不得指向头部自身
    """
    if len(msg) < 12:
        raise ParseError("长度 %d < 12，连头部都不全" % len(msg))
    if msg[:8] != SIG:
        raise ParseError("签名不符: %r" % msg[:8])
    mtype = struct.unpack("<I", msg[8:12])[0]
    if expect_type and mtype != expect_type:
        raise ParseError("MessageType=%d，期望 %d" % (mtype, expect_type))

    if mtype == 1:
        hdr, layout = 0x20, TYPE1_LAYOUT
    elif mtype == 2:
        hdr, layout = 0x30, TYPE2_LAYOUT
    elif mtype == 3:
        hdr, layout = 0x40, TYPE3_LAYOUT
    else:
        raise ParseError("未知 MessageType=%d" % mtype)

    out = {"type": mtype, "flags": None, "fields": {}}
    for name, off, size, _ in layout:
        if off is None or off + (size or 0) > len(msg):
            continue
        if name == "NegotiateFlags":
            out["flags"] = struct.unpack("<I", msg[off:off + 4])[0]
            out["flags_decoded"] = decode_flags(out["flags"])
        elif name.endswith("Fields"):
            ln, mx, bo = _secbuf(msg, off)
            if ln == 0 and mx == 0:                 # 空字段：Offset 允许为 0
                out["fields"][name.replace("Fields", "")] = b""
                continue
            if ln != mx:
                raise ParseError("%s: Len(%d) != MaxLen(%d)" % (name, ln, mx))
            if bo < hdr:
                raise ParseError("%s: BufferOffset=0x%x 落在头部内" % (name, bo))
            if bo + ln > len(msg):
                raise ParseError("%s: offset+len=%d > total=%d（越界）" % (name, bo + ln, len(msg)))
            out["fields"][name.replace("Fields", "")] = msg[bo:bo + ln]
        elif name == "ServerChallenge":
            out["challenge"] = msg[off:off + 8].hex()
        elif name == "Reserved":
            if msg[off:off + 8] != b"\x00" * 8:
                raise ParseError("Reserved 非 0")
    return out


def parse_naive(msg: bytes) -> dict:
    """刻意做成"只按固定偏移读、不做任何校验"——用于对照 fuzz 结果。"""
    mtype = struct.unpack("<I", msg[8:12])[0]
    ln, mx, bo = struct.unpack("<HHI", msg[12:20])
    return {"type": mtype, "target_len": ln, "target_off": bo,
            "flags": struct.unpack("<I", msg[20:24])[0] if len(msg) >= 24 else 0}


def strip_sign_bits(flags: int) -> int:
    return flags & ~(0x00000010 | 0x00000020 | 0x00008000)


def dump_layout(layout, title):
    print("\n== %s ==" % title)
    print("  %-34s %-7s %-5s %s" % ("field", "offset", "size", "note"))
    print("  " + "-" * 82)
    for name, off, size, note in layout:
        print("  %-34s 0x%04x  %-5s %s" % (name, off, "?" if size is None else size, note))


def main(argv):
    n_fuzz = 5000
    if "--fuzz" in argv:
        n_fuzz = int(argv[argv.index("--fuzz") + 1])
    as_json = "--json" in argv

    t1 = build_type1()
    t2 = build_type2()
    t3 = build_type3()

    print("== E12 NTLMSSP 构造（无 impacket）==")
    print("Type1 len = %d" % len(t1))
    print("  hex = %s" % t1.hex())
    print("Type2 len = %d" % len(t2))
    print("  hex = %s" % t2.hex())
    print("Type3 len = %d" % len(t3))
    print("  hex = %s" % t3.hex())

    dump_layout(TYPE1_LAYOUT, "Type1 / NEGOTIATE 字段偏移（MS-NLMP 2.2.2.1）")
    dump_layout(TYPE2_LAYOUT, "Type2 / CHALLENGE 字段偏移（MS-NLMP 2.2.2.2）")
    dump_layout(TYPE3_LAYOUT, "Type3 / AUTHENTICATE 字段偏移（MS-NLMP 2.2.2.3）")

    print("\n== E13 解析回验 ==")
    p1 = parse_strict(t1, 1)
    p2 = parse_strict(t2, 2)
    p3 = parse_strict(t3, 3)
    print("Type1 flags = 0x%08x" % p1["flags"])
    print("  -> %s" % ", ".join(p1["flags_decoded"]))
    print("Type2 flags = 0x%08x  challenge = %s  target = %r"
          % (p2["flags"], p2["challenge"], p2["fields"]["TargetName"].decode("utf-16-le")))
    print("Type3 user = %r  domain = %r  ws = %r"
          % (p3["fields"]["UserName"].decode("utf-16-le"),
             p3["fields"]["DomainName"].decode("utf-16-le"),
             p3["fields"]["Workstation"].decode("utf-16-le")))

    print("\n== E14 relay 的全部密码学操作：清 3 个位 ==")
    before = p2["flags"]
    after = strip_sign_bits(before)
    print("剥离前 0x%08x -> %s" % (before, ", ".join(decode_flags(before))))
    print("剥离后 0x%08x -> %s" % (after, ", ".join(decode_flags(after))))
    print("差值 = 0x%08x（SIGN 0x10 + SEAL 0x20 + ALWAYS_SIGN 0x8000）" % (before ^ after))
    t2s = build_type2(flags=after)
    p2s = parse_strict(t2s, 2)
    print("清位后仍可解析: %s；长度 %d -> %d（不变）" % (bool(p2s), len(t2), len(t2s)))

    print("\n== E15 fuzz：朴素解析器 vs 严格解析器（%d 次变异）==" % n_fuzz)
    random.seed(20261115)
    naive_ok = naive_err = strict_ok = strict_err = 0
    strict_reasons = {}
    for _ in range(n_fuzz):
        b = bytearray(t2)
        for _ in range(random.randint(1, 3)):
            b[random.randrange(len(b))] ^= 1 << random.randrange(8)
        b = bytes(b)
        try:
            parse_naive(b)
            naive_ok += 1
        except Exception:
            naive_err += 1
        try:
            parse_strict(b, 2)
            strict_ok += 1
        except ParseError as e:
            strict_err += 1
            key = str(e).split(":")[0].split("（")[0][:28]
            strict_reasons[key] = strict_reasons.get(key, 0) + 1
        except Exception as e:
            strict_err += 1
            strict_reasons[type(e).__name__] = strict_reasons.get(type(e).__name__, 0) + 1
    print("朴素解析器: 正常 %d | 异常 %d   ← '0 异常' 不代表健壮，代表不校验"
          % (naive_ok, naive_err))
    print("严格解析器: 通过 %d | 拒绝 %d" % (strict_ok, strict_err))
    print("拒绝原因分布（前 5）:")
    for k, v in sorted(strict_reasons.items(), key=lambda x: -x[1])[:5]:
        print("  %-32s %d" % (k, v))

    print("\n== E16 手工越界测试（长度字段 0xffff）==")
    bad = bytearray(t2)
    struct.pack_into("<H", bad, 0x0C, 0xFFFF)          # TargetNameFields.Len
    try:
        parse_strict(bytes(bad), 2)
        print("FAIL 严格解析器没拦住 Len=0xffff")
        rc = 2
    except ParseError as e:
        print("PASS 严格解析器拦住了: %s" % e)
        rc = 0
    print("朴素解析器对同一输入: %s（照常返回 target_len=65535，无告警）"
          % parse_naive(bytes(bad))["target_len"])

    print("\n== E17 结论（写进报告时照抄这段）==")
    print("  - relay 不依赖漏洞，只依赖服务端是否强制签名；本脚本改的 4 个字节是")
    print("    flags 字段 0x14..0x17（Type2 偏移），不是 Challenge，也不是 response。")
    print("  - 解析器的安全性不来自'变异多少次不崩'，而来自'越界/长度不一致是否被拒绝'。")
    if as_json:
        print(json.dumps({"naive_ok": naive_ok, "strict_err": strict_err,
                          "type1_len": len(t1), "type2_len": len(t2),
                          "type3_len": len(t3)}, ensure_ascii=False))
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
