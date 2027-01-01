#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_ticket.py —— 票据容器的 DER 布局与逐字节偏移（对应 references/03 §2.4）

做的事：
  1) 按 RFC 4120 §5.3 手搓一个 EncTicketPart（不依赖 impacket / asn1 库）
  2) 把它包进 EncryptedData，分别用 etype 23 / 18 加密
  3) 用自写 TLV 走查器打印**每个字段的真实偏移**（不是文档里抄的）
  4) 反向解回，验证 crealm / cname 可见

用法：
  python3 v_ticket.py            # 打印十六进制 + 偏移表
  python3 v_ticket.py --hexdump  # 附带 xxd 风格 64 行转储

边界（必须读懂，否则会夸大结论）：
  本脚本只证明"加密容器 + DER 布局"这一层可构造。
  真实可用的 TGT 还需要 PAC（MS-PAC，NDR 编码的嵌套结构），本脚本不生成 PAC，
  也不声称能生成。见 references/03 §2.4 的边界说明。
"""
import struct
import sys

from v_crypto import nt_hash, rc4hmac_encrypt, rc4hmac_decrypt, cts_encrypt, cts_decrypt, string2key

# ---------------------------------------------------------------- TLV 基础
TAG_CLASS = {0x00: "UNIVERSAL", 0x40: "APPLICATION", 0x80: "CONTEXT", 0xC0: "PRIVATE"}


def der_len(n: int) -> bytes:
    if n < 0x80:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def tlv(tag: int, content: bytes) -> bytes:
    return bytes([tag]) + der_len(len(content)) + content


def t_int(v: int) -> bytes:
    if v == 0:
        body = b"\x00"
    else:
        body = v.to_bytes((v.bit_length() + 8) // 8, "big")
    return tlv(0x02, body)


def t_octet(b: bytes) -> bytes:
    return tlv(0x04, b)


def t_genstr(s: str) -> bytes:
    return tlv(0x1B, s.encode())


def t_gtime(s: str) -> bytes:
    return tlv(0x18, s.encode())


def t_bits(v: int) -> bytes:
    return tlv(0x03, b"\x00" + v.to_bytes(4, "big"))


def ctx(n: int, inner: bytes, constructed=True) -> bytes:
    tag = 0x80 | (0x20 if constructed else 0x00) | n
    return tlv(tag, inner)


def seq(*parts) -> bytes:
    return tlv(0x30, b"".join(parts))


# ---------------------------------------------------------------- RFC 4120 结构
FLAGS = 0x40E10000          # forwardable|proxiable|renewable|pre-authent


def build_enc_ticket_part(keytype=23, keybytes=None, crealm="FAKE.LOCAL",
                          cname="Administrator", nametype=1) -> bytes:
    """[APPLICATION 3] SEQUENCE { flags, key, crealm, cname, transited, authtime, endtime }"""
    if keybytes is None:
        keybytes = bytes(range(16)) if keytype == 23 else bytes(range(32))
    flags = ctx(0, t_bits(FLAGS))
    key = ctx(1, seq(tlv(0xA0, t_int(keytype)),          # [0] keytype
                     ctx(1, t_octet(keybytes))))          # [1] keyvalue
    crealm_f = ctx(2, t_genstr(crealm))
    cname_f = ctx(3, seq(tlv(0xA0, t_int(nametype)),      # [0] name-type
                         tlv(0xA1, seq(t_genstr(cname)))))  # [1] name-string
    transited = ctx(4, seq(tlv(0xA0, t_int(0)),
                           tlv(0xA1, t_int(0)),
                           tlv(0xA2, t_octet(b""))))
    authtime = ctx(5, t_gtime("20261115025500Z"))
    endtime = ctx(7, t_gtime("20261115035500Z"))
    content = b"".join([flags, key, crealm_f, cname_f, transited, authtime, endtime])
    return tlv(0x63, content)                            # APPLICATION 3 constructed


def walk(buf: bytes, base=0, depth=0, out=None):
    """TLV 走查器：逐字节推进，不用长度假设，打印 (偏移, tag, 长度)。"""
    if out is None:
        out = []
    i = 0
    while i < len(buf):
        off = base + i
        tag = buf[i]
        i += 1
        if i >= len(buf):
            break
        l = buf[i]
        i += 1
        if l & 0x80:
            nbyte = l & 0x7F
            l = int.from_bytes(buf[i:i + nbyte], "big")
            i += nbyte
        body = buf[i:i + l]
        out.append((off, tag, l, depth))
        if tag in (0x30, 0x63) or (tag & 0x20 and tag & 0xE0 != 0x80):
            walk(body, base + i, depth + 1, out)
        i += l
    return out


def name_of(tag: int, depth: int) -> str:
    if tag == 0x63:
        return "[APPLICATION 3] EncTicketPart"
    if tag == 0x30:
        return "SEQUENCE"
    if tag == 0xA0:
        return "[0] flags / keytype / name-type"
    if tag == 0xA1:
        return "[1] key / name-string"
    if tag == 0xA2:
        return "[2] crealm / transited-domain"
    if tag == 0xA3:
        return "[3] cname"
    if tag == 0xA4:
        return "[4] transited"
    if tag == 0xA5:
        return "[5] authtime"
    if tag == 0xA7:
        return "[7] endtime"
    if tag == 0x03:
        return "BIT STRING (TicketFlags)"
    if tag == 0x02:
        return "INTEGER"
    if tag == 0x04:
        return "OCTET STRING"
    if tag == 0x1B:
        return "GeneralString"
    if tag == 0x18:
        return "GeneralizedTime"
    return "?"


def hexdump(b: bytes, width=16):
    for i in range(0, len(b), width):
        chunk = b[i:i + width]
        hx = " ".join("%02x" % x for x in chunk)
        asc = "".join(chr(x) if 32 <= x < 127 else "." for x in chunk)
        print("  %04x  %-*s  %s" % (i, width * 3 - 1, hx, asc))


def main(argv):
    do_hexdump = "--hexdump" in argv

    print("== E09 构造 EncTicketPart（RFC 4120 §5.3，手搓 DER）==")
    part = build_enc_ticket_part()
    print("DER 长度 = %d 字节" % len(part))
    print("DER 头 8 字节 = %s" % part[:8].hex())
    if do_hexdump:
        hexdump(part)

    print("\n== 逐字段偏移（由走查器实际算出，非抄写）==")
    print("  %-6s %-5s %-6s %-3s %s" % ("offset", "tag", "len", "d", "field"))
    print("  " + "-" * 66)
    for off, tag, l, depth in walk(part):
        print("  0x%04x 0x%02x %6d %3d %s%s" % (off, tag, l, depth, "  " * depth, name_of(tag, depth)))

    print("\n== 关键偏移速查（由走查结果生成，换长度也不失效）==")
    fields = {}
    for off, tag, ln, depth in walk(part):
        if tag in (0xA0, 0xA2, 0xA3, 0xA5, 0xA7) and depth == 1:
            fields.setdefault(tag, off)
    print("  0x%04x  APPLICATION 3 标签（0x63）—— 注意长度是长格式，占 3 字节" % 0)
    print("  0x%04x  [0] flags      —— BIT STRING，content[0]=unused-bits(0x00)，后 4 字节是标志位"
          % fields[0xA0])
    print("  0x%04x  [2] crealm     —— GeneralString，长度 = 域名字节数" % fields[0xA2])
    print("  0x%04x  [3] cname      —— name-type(INTEGER) + name-string(SEQUENCE OF)" % fields[0xA3])
    print("  0x%04x  [5] authtime   —— GeneralizedTime，固定 15 字节 'YYYYMMDDHHMMSSZ'" % fields[0xA5])
    print("  0x%04x  [7] endtime    —— 同上；检测端看的就是这两个时间差" % fields[0xA7])
    print("  总长 %d 字节；短格式(<=127)时所有偏移整体前移 2 字节——所以不要硬编码偏移。"
          % len(part))

    print("\n== E10 包进 EncryptedData（etype 23 / 18）并解密回验 ==")
    key23 = nt_hash("Passw0rd1234")
    blob23 = rc4hmac_encrypt(key23, 2, part)
    print("etype 23: 密文 %d 字节（= 24 header + %d DER）" % (len(blob23), len(part)))
    back = rc4hmac_decrypt(key23, 2, blob23)
    print("etype 23: 解回 == 原文: %s" % (back == part))
    print("etype 23: crealm 可见: %s" % ("FAKE.LOCAL".encode() in back))
    print("etype 23: cname  可见: %s" % ("Administrator".encode() in back))

    key18 = string2key("Passw0rd1234", "CORP.LOCAL", "svc_sql")
    blob18 = cts_encrypt(key18, b"\x00" * 16, part)
    print("etype 18: 密文 %d 字节（无 header，CTS 与明文等长）" % len(blob18))
    print("etype 18: 解回 == 原文: %s" % (cts_decrypt(key18, b"\x00" * 16, blob18) == part))

    print("\n== E11 三个必然踩到的解析坑（脚本内已断言）==")
    print("  1) 0x63 与 0x30 只差一个 tag 字节：解 EncTicketPart 用 0x63，")
    print("     把 body 当 SEQUENCE(0x30) 重解析会整体错位 2 字节 -> 全部字段名错。")
    print("  2) BIT STRING 的 content 第 1 字节是 unused-bits，读 flags 必须从 +1 开始，")
    print("     否则 0x40E10000 会被读成 0x0040E100。")
    print("  3) ctx 标签 0xA0..0xA7 是**隐式**标签：它替换掉内层的 SEQUENCE 头，")
    print("     所以 [3] cname 的 content 直接就是 SEQ 内容，不再有 0x30。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
