#!/usr/bin/env python3
"""chacha20_tool.py — 纯 Python ChaCha20（RFC 7539），用于还原字符串表与加密载荷

用法:
  # 解密
  python3 chacha20_tool.py --key-hex <64 hex> --nonce-hex <24 hex> --in blob.bin --out plain.bin
  # 自定义 counter（很多实现从 1 开始）
  python3 chacha20_tool.py ... --counter 1
  # 先试 counter 0，再试 1，输出都以 7f454c46 开头则报告
  python3 chacha20_tool.py --key-hex ... --nonce-hex ... --in blob.bin --probe
  # 只用 key 随机生成 nonce 全零试解（当 nonce 未知时）
  python3 chacha20_tool.py --key-hex ... --in blob.bin --nonce-zero --probe
  # 直接从二进制里挖 key：给定偏移读 32 字节
  python3 chacha20_tool.py --key-from-file f.bin --key-offset 0x1000 ...

说明: 密文长度任意；输出与输入等长（流密码）。
"""
import sys, struct, argparse

MASK = 0xffffffff


def rotl(v, n):
    return ((v << n) & MASK) | (v >> (32 - n))


def qr(x, a, b, c, d):
    x[a] = (x[a] + x[b]) & MASK; x[d] ^= x[a]; x[d] = rotl(x[d], 16)
    x[c] = (x[c] + x[d]) & MASK; x[b] ^= x[c]; x[b] = rotl(x[b], 12)
    x[a] = (x[a] + x[b]) & MASK; x[d] ^= x[a]; x[d] = rotl(x[d], 8)
    x[c] = (x[c] + x[d]) & MASK; x[b] ^= x[c]; x[b] = rotl(x[b], 7)


def block(key, nonce, counter):
    if len(key) != 32:
        raise ValueError("key 必须 32 字节")
    if len(nonce) != 12:
        raise ValueError("nonce 必须 12 字节（IETF）")
    st = list(struct.unpack("<4I", b"expand 32-byte k"))
    st += list(struct.unpack("<8I", key))
    st.append(counter & MASK)
    st += list(struct.unpack("<3I", nonce))
    w = st[:]
    for _ in range(10):
        qr(w, 0, 4, 8, 12); qr(w, 1, 5, 9, 13)
        qr(w, 2, 6, 10, 14); qr(w, 3, 7, 11, 15)
        qr(w, 0, 5, 10, 15); qr(w, 1, 6, 11, 12)
        qr(w, 2, 7, 8, 13); qr(w, 3, 4, 9, 14)
    out = struct.pack("<16I", *[(w[i] + st[i]) & MASK for i in range(16)])
    return out


def crypt(data, key, nonce, counter=0):
    out = bytearray(len(data))
    for i in range(0, len(data), 64):
        ks = block(key, nonce, counter + i // 64)
        chunk = data[i:i + 64]
        out[i:i + len(chunk)] = bytes(a ^ b for a, b in zip(chunk, ks))
    return bytes(out)


def looks_like_container(b):
    if b[:4] == b"\x7fELF":
        return "ELF"
    if b[:4] == b"dex\n":
        return "DEX"
    if b[:4] == b"PK\x03\x04":
        return "ZIP"
    if b[:2] == b"\x1f\x8b":
        return "GZIP"
    if b[:1] == b"\x78" and len(b) > 1 and b[1] in (0x01, 0x9c, 0xda):
        return "ZLIB"
    if b[:1] == b"{" or b[:1] == b"[":
        return "JSON"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--key-hex")
    ap.add_argument("--key-from-file")
    ap.add_argument("--key-offset", type=lambda x: int(x, 0))
    ap.add_argument("--nonce-hex")
    ap.add_argument("--nonce-zero", action="store_true")
    ap.add_argument("--counter", type=int, default=0)
    ap.add_argument("--in", dest="inp")
    ap.add_argument("--out")
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--skip", type=int, default=0, help="跳过前 N 字节（有时前置头部）")
    a = ap.parse_args()

    key = None
    if a.key_hex:
        key = bytes.fromhex(a.key_hex.replace(" ", ""))
    elif a.key_from_file and a.key_offset is not None:
        key = open(a.key_from_file, "rb").read()[a.key_offset:a.key_offset + 32]
    if not key:
        sys.exit("需要 --key-hex 或 --key-from-file/--key-offset")
    if len(key) != 32:
        sys.exit(f"key 长度 {len(key)}，应为 32")

    nonce = bytes(12) if a.nonce_zero else (
        bytes.fromhex(a.nonce_hex.replace(" ", "")) if a.nonce_hex else None)
    if nonce is None:
        sys.exit("需要 --nonce-hex 或 --nonce-zero")
    if len(nonce) != 12:
        sys.exit(f"nonce 长度 {len(nonce)}，应为 12")

    data = open(a.inp, "rb").read() if a.inp else sys.stdin.buffer.read()
    head, body = (data[:a.skip], data[a.skip:])

    counters = [a.counter, 0, 1] if a.probe else [a.counter]
    seen = []
    for c in counters:
        if c in seen:
            continue
        seen.append(c)
        pt = crypt(body, key, nonce, c)
        kind = looks_like_container(pt)
        tag = f"  <== 看起来是 {kind}" if kind else ""
        print(f"[counter={c}] 前 16 字节: {pt[:16].hex(' ')}{tag}")
        if kind and a.out:
            open(a.out, "wb").write(head + pt)
            print(f"    已写入 {a.out}")
            return
        if not a.probe:
            if a.out:
                open(a.out, "wb").write(head + pt)
                print(f"[+] 已写入 {a.out} ({len(head+pt):,} 字节)")
            else:
                sys.stdout.buffer.write(head + pt)


if __name__ == "__main__":
    main()
