#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""shellgen.py — shellcode 编码器与格式转换

做三件事：
  1. 读入 raw shellcode（或用 --demo 生成测试字节）
  2. 按指定算法编码（xor / xor2 / rot / reverse+xor / b64+xor）
  3. 输出成 C 数组、Python bytes、hex、raw 之一，并附带对应的解码器代码

用法：
    python3 shellgen.py --in payload.bin --enc xor --key 0xAB --fmt c
    python3 shellgen.py --in payload.bin --enc xor2 --fmt py
    python3 shellgen.py --demo --fmt c              # NOP sled 测试用
    python3 shellgen.py --in p.bin --enc b64xor --key 0x5A --fmt c --decoder

退出码：0 正常；1 参数或文件错误
依赖：仅标准库。

说明：
  --demo 生成的是 NOP sled + ret（0x90*N + 0xC3），只用于验证加载器流程，
  不是真正的功能 shellcode。真实 payload 用 msfvenom 或自己汇编后 --in 读入。
"""
from __future__ import annotations

import argparse
import base64
import sys


# ---------------------------------------------------------------- 编码器
def enc_xor(data: bytes, key: int) -> bytes:
    return bytes(b ^ (key & 0xFF) for b in data)


def enc_xor2(data: bytes, key: int) -> bytes:
    """双字节循环密钥：奇数位用 key，偶数位用 key^0xFF。"""
    k1, k2 = key & 0xFF, (key ^ 0xFF) & 0xFF
    return bytes(b ^ (k1 if i % 2 == 0 else k2) for i, b in enumerate(data))


def enc_rot(data: bytes, key: int) -> bytes:
    """按 key 做模 256 加法（等价于循环位移）。"""
    return bytes((b + key) & 0xFF for b in data)


def enc_rev_xor(data: bytes, key: int) -> bytes:
    return enc_xor(data[::-1], key)


def enc_b64xor(data: bytes, key: int) -> bytes:
    return base64.b64encode(enc_xor(data, key))


ENCODERS = {
    "none":    (lambda d, k: d,          "无编码"),
    "xor":     (enc_xor,                 "单字节 XOR"),
    "xor2":    (enc_xor2,                "双字节循环 XOR"),
    "rot":     (enc_rot,                 "模 256 加法"),
    "revxor":  (enc_rev_xor,             "反转 + XOR"),
    "b64xor":  (enc_b64xor,              "XOR 后 Base64"),
}


# ---------------------------------------------------------------- 输出格式
def fmt_c(data: bytes, name="buf") -> str:
    lines = ["unsigned char %s[] = {" % name]
    for i in range(0, len(data), 16):
        chunk = data[i:i + 16]
        lines.append("    " + ", ".join("0x%02X" % b for b in chunk) + ",")
    lines.append("};")
    lines.append("unsigned int %s_len = %d;" % (name, len(data)))
    return "\n".join(lines)


def fmt_py(data: bytes) -> str:
    return "buf = bytes([%s])" % ", ".join("0x%02X" % b for b in data)


def fmt_hex(data: bytes) -> str:
    return data.hex()


def fmt_raw(data: bytes) -> bytes:
    return data


FORMATS = {"c": fmt_c, "py": fmt_py, "hex": fmt_hex, "raw": fmt_raw}


# ---------------------------------------------------------------- 解码器模板
DECODER_C = {
    "xor": '''// 解码：单字节 XOR
void decode(unsigned char *buf, unsigned int len, unsigned char key) {
    for (unsigned int i = 0; i < len; i++) buf[i] ^= key;
}''',
    "xor2": '''// 解码：双字节循环 XOR
void decode(unsigned char *buf, unsigned int len, unsigned char key) {
    unsigned char k1 = key, k2 = key ^ 0xFF;
    for (unsigned int i = 0; i < len; i++) buf[i] ^= (i % 2 == 0) ? k1 : k2;
}''',
    "rot": '''// 解码：模 256 减法
void decode(unsigned char *buf, unsigned int len, unsigned char key) {
    for (unsigned int i = 0; i < len; i++) buf[i] = (unsigned char)(buf[i] - key);
}''',
    "revxor": '''// 解码：XOR 后反转
void decode(unsigned char *buf, unsigned int len, unsigned char key) {
    for (unsigned int i = 0; i < len; i++) buf[i] ^= key;
    for (unsigned int i = 0, j = len - 1; i < j; i++, j--) {
        unsigned char t = buf[i]; buf[i] = buf[j]; buf[j] = t;
    }
}''',
    "b64xor": '''// 解码：Base64 后 XOR（先用你自己的 base64 解码成 raw，再调这个）
void decode(unsigned char *buf, unsigned int len, unsigned char key) {
    for (unsigned int i = 0; i < len; i++) buf[i] ^= key;
}''',
    "none": "// 无编码，无需解码",
}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="shellcode 编码器与格式转换")
    ap.add_argument("--in", dest="inp", default=None, help="输入 raw shellcode 文件")
    ap.add_argument("--demo", action="store_true", help="生成 NOP sled 测试字节")
    ap.add_argument("--demo-len", type=int, default=64, help="--demo 的字节数，默认 64")
    ap.add_argument("--enc", default="xor", choices=list(ENCODERS), help="编码算法")
    ap.add_argument("--key", default="0xAB", help="编码密钥，支持 0x 前缀")
    ap.add_argument("--fmt", default="c", choices=list(FORMATS), help="输出格式")
    ap.add_argument("--out", default=None, help="输出文件（默认 stdout）")
    ap.add_argument("--decoder", action="store_true", help="附带生成对应解码器代码")
    ap.add_argument("--var", default="buf", help="C 变量名")
    a = ap.parse_args(argv)

    if not a.inp and not a.demo:
        print("FAIL 需要 --in <文件> 或 --demo")
        return 1

    if a.demo:
        raw = b"\x90" * max(1, a.demo_len - 1) + b"\xC3"
        src = "demo(NOP sled + ret)"
    else:
        try:
            raw = open(a.inp, "rb").read()
        except OSError as e:
            print("FAIL 读文件失败: %s" % e)
            return 1
        src = a.inp

    if not raw:
        print("FAIL 空文件")
        return 1

    key = int(a.key, 0) & 0xFF
    fn, desc = ENCODERS[a.enc]
    enc = fn(raw, key)

    out_parts = []
    if a.fmt == "raw":
        payload = enc
        if a.out:
            open(a.out, "wb").write(payload)
            print("OK  写出 %s（%d 字节，%s，key=0x%02X）" % (a.out, len(payload), a.enc, key))
            return 0
        sys.stdout.buffer.write(payload)
        return 0

    out_parts.append("// 源: %s  原始 %d 字节 -> 编码 %d 字节" % (src, len(raw), len(enc)))
    out_parts.append("// 算法: %s (key=0x%02X)" % (desc, key))
    out_parts.append("")
    out_parts.append(FORMATS[a.fmt](enc))
    if a.decoder and a.fmt == "c":
        out_parts.append("")
        out_parts.append(DECODER_C[a.enc])

    text = "\n".join(out_parts) + "\n"
    if a.out:
        open(a.out, "w", encoding="utf-8").write(text)
        print("OK  写出 %s（%s，key=0x%02X，%d 字节）" % (a.out, a.enc, key, len(enc)))
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
