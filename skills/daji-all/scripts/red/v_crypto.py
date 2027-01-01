#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_crypto.py —— 身份与票据链的逐字节验证（对应 references/03-identity-and-tickets.md）

自检来源全部为官方向量，不依赖任何第三方红队工具：
  MD4       RFC 1320 A.5         （rfc1320.txt 第 1048-1064 行）
  RC4       RFC 6229 §2          （第 128 行起，key=0102030405 等）
  RC4-HMAC  RFC 4757 §3          （第 309 行 ENCRYPT 伪代码）
  PBKDF2    RFC 3962 附录 B      （第 690 行起）
  AES-CTS   RFC 3962 附录 B      （47 / 49 / 64 字节三组向量）

用法：
  python3 v_crypto.py            # 全部自检
  python3 v_crypto.py --bench    # 加跑吞吐测量（离线成本模型用）
  python3 v_crypto.py --json     # 机读输出

退出码：0 全通过；2 有向量不符（说明实现有 bug，文档里的数字不可用）
"""
import hashlib
import hmac
import json
import os
import struct
import sys
import time

M32 = 0xFFFFFFFF
RESULTS = []


def check(name, got, want, extra=""):
    ok = got == want
    RESULTS.append({"name": name, "ok": ok, "got": str(got), "want": str(want), "extra": extra})
    print(("PASS " if ok else "FAIL ") + name + ("  " + extra if extra else ""))
    if not ok:
        print("     got  = " + str(got))
        print("     want = " + str(want))
    return ok


def note(name, ok, extra=""):
    RESULTS.append({"name": name, "ok": ok, "extra": extra})
    print(("PASS " if ok else "FAIL ") + name + ("  " + extra if extra else ""))
    return ok


# ---------------------------------------------------------------- MD4 (RFC 1320)
def _rol(v, s):
    v &= M32
    return ((v << s) | (v >> (32 - s))) & M32


def _F(x, y, z):
    return (x & y) | (~x & M32 & z)


def _G(x, y, z):
    return (x & y) | (x & z) | (y & z)


def _H(x, y, z):
    return x ^ y ^ z


_S1 = (3, 7, 11, 19)
_S2 = (3, 5, 9, 13)
_S3 = (3, 9, 11, 15)
_ORD3 = (0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15)


def md4(data: bytes) -> bytes:
    """纯标准库实现（RFC 1320 §3.1-3.4）。

    三个容易写错的偏移：
      1) 0x80 追加在 len(data) 处，之后补 0x00 到 (len+1) % 64 == 56；
      2) 最后 8 字节是 **比特数** 的 little-endian，不是字节数；
      3) 每轮结束后 a,b,c,d 要整体右移（a,b,c,d = d,a,b,c），不是只更新 a。
    """
    msg = bytearray(data)
    bitlen = (len(data) * 8) & 0xFFFFFFFFFFFFFFFF
    msg.append(0x80)
    while len(msg) % 64 != 56:
        msg.append(0)
    msg += bitlen.to_bytes(8, "little")

    h = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476]
    for off in range(0, len(msg), 64):
        X = list(struct.unpack("<16I", msg[off:off + 64]))
        a, b, c, d = h

        for i in range(16):                       # 轮 1：顺序 0..15
            a = _rol(a + _F(b, c, d) + X[i], _S1[i % 4])
            a, b, c, d = d, a, b, c

        for i in range(16):                       # 轮 2：列优先 (i%4)*4 + i//4
            k = (i % 4) * 4 + i // 4
            a = _rol(a + _G(b, c, d) + X[k] + 0x5A827999, _S2[i % 4])
            a, b, c, d = d, a, b, c

        for i in range(16):                       # 轮 3：固定乱序表
            a = _rol(a + _H(b, c, d) + X[_ORD3[i]] + 0x6ED9EBA1, _S3[i % 4])
            a, b, c, d = d, a, b, c

        h = [(h[0] + a) & M32, (h[1] + b) & M32, (h[2] + c) & M32, (h[3] + d) & M32]

    return struct.pack("<4I", *h)


# ---------------------------------------------------------------- NTLM
def nt_hash(password: str) -> bytes:
    """NT hash = MD4(UTF-16LE(password))；16 字节、无 salt、无迭代。"""
    return md4(password.encode("utf-16-le"))


# ---------------------------------------------------------------- RC4 (RFC 6229)
def rc4_keystream(key: bytes, n: int) -> bytes:
    S = list(range(256))
    j = 0
    for i in range(256):
        j = (j + S[i] + key[i % len(key)]) & 0xFF
        S[i], S[j] = S[j], S[i]
    out = bytearray()
    i = j = 0
    for _ in range(n):
        i = (i + 1) & 0xFF
        j = (j + S[i]) & 0xFF
        S[i], S[j] = S[j], S[i]
        out.append(S[(S[i] + S[j]) & 0xFF])
    return bytes(out)


def rc4(key: bytes, data: bytes) -> bytes:
    ks = rc4_keystream(key, len(data))
    return bytes(a ^ b for a, b in zip(data, ks))


# ---------------------------------------------------------------- RC4-HMAC (RFC 4757)
LAYOUT = [
    ("Checksum",   0, 16, "HMAC-MD5(K2, confounder||plaintext)"),
    ("Confounder", 16, 8, "随机；与 data 共用同一条 RC4 keystream"),
    ("Data",       24, None, "RC4(K3, confounder||plaintext) 的第 8 字节之后"),
]


def rc4hmac_keys(key: bytes, usage: int):
    """K1 = HMAC(K, LE32(usage))；K2 = K1；K3 = HMAC(K1, checksum)。"""
    K1 = hmac.new(key, struct.pack("<I", usage), hashlib.md5).digest()
    return K1, K1


def rc4hmac_encrypt(key: bytes, usage: int, plaintext: bytes, confounder: bytes = None) -> bytes:
    if confounder is None:
        confounder = os.urandom(8)
    assert len(confounder) == 8, "confounder 必须正好 8 字节"
    K1, K2 = rc4hmac_keys(key, usage)
    cksum = hmac.new(K2, confounder + plaintext, hashlib.md5).digest()
    K3 = hmac.new(K1, cksum, hashlib.md5).digest()
    stream = rc4(K3, confounder + plaintext)       # 一次初始化，连续吃完 8+N 字节
    return cksum + confounder + stream[8:]


def rc4hmac_decrypt(key: bytes, usage: int, blob: bytes) -> bytes:
    if len(blob) < 24:
        raise ValueError("密文长度 %d < 24（header 16+8）；先检查是不是漏了 confounder" % len(blob))
    cksum, confounder, body = blob[:16], blob[16:24], blob[24:]
    K1, _ = rc4hmac_keys(key, usage)
    K3 = hmac.new(K1, cksum, hashlib.md5).digest()
    plain = rc4(K3, confounder + body)[8:]
    want = hmac.new(K1, confounder + plain, hashlib.md5).digest()
    if not hmac.compare_digest(cksum, want):
        raise ValueError("CHECKSUM ERROR（usage=%d 或密钥不对）" % usage)
    return plain


# ---------------------------------------------------------------- PBKDF2 / string2key
def string2key(password: str, realm: str, principal: str, iter=4096, dklen=32) -> bytes:
    """RFC 3962 §A：salt = realm || principal（UTF-8，无分隔符），iter=4096。"""
    salt = (realm + principal).encode("utf-8")
    return hashlib.pbkdf2_hmac("sha1", password.encode("utf-8"), salt, iter, dklen)


# ---------------------------------------------------------------- AES-CTS (CBC-CS3)
def _aes_ecb_enc(key: bytes, block: bytes) -> bytes:
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    c = Cipher(algorithms.AES(key), modes.ECB()).encryptor()
    return c.update(block) + c.finalize()


def _aes_ecb_dec(key: bytes, block: bytes) -> bytes:
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    c = Cipher(algorithms.AES(key), modes.ECB()).decryptor()
    return c.update(block) + c.finalize()


def _xor(a: bytes, b: bytes) -> bytes:
    return bytes(x ^ y for x, y in zip(a, b))


def _cbc_encrypt(key: bytes, iv: bytes, data: bytes) -> bytes:
    out, prev = b"", iv
    for i in range(0, len(data), 16):
        prev = _aes_ecb_enc(key, _xor(data[i:i + 16], prev))
        out += prev
    return out


def _cbc_decrypt(key: bytes, iv: bytes, data: bytes) -> bytes:
    out, prev = b"", iv
    for i in range(0, len(data), 16):
        cur = data[i:i + 16]
        out += _xor(_aes_ecb_dec(key, cur), prev)
        prev = cur
    return out


def cts_encrypt(key: bytes, iv: bytes, data: bytes) -> bytes:
    """NIST SP 800-38A Addendum 的 CBC-CS3（Kerberos 用这一种）。

    r = n % 16：
      r == 0  → 先做普通 CBC，再把最后两块交换（RFC 3962 明确要求）
      1<=r<16 → 前 n-2 块普通 CBC；C_n* = E(P_{n-1} XOR C_{n-2})；
                C_n = C_n*[0:r]；
                C_{n-1} = E( (P_n || C_n*[r:]) XOR (C_n || 0^{16-r}) )
    """
    n = len(data)
    if n < 16:
        raise ValueError("CTS 要求 >= 16 字节，收到 %d" % n)
    r = n % 16
    if r == 0:
        out = _cbc_encrypt(key, iv, data)
        if n >= 32:
            out = out[:-32] + out[-16:] + out[-32:-16]
        return out

    m = (n + 15) // 16
    head = data[: (m - 2) * 16]
    p_prev = data[(m - 2) * 16:(m - 1) * 16]
    p_last = data[(m - 1) * 16:]
    out = _cbc_encrypt(key, iv, head)
    prev = iv if not out else out[-16:]
    c_star = _aes_ecb_enc(key, _xor(p_prev, prev))
    c_n = c_star[:r]
    c_prev = _aes_ecb_enc(key, _xor(p_last + c_star[r:], c_n + b"\x00" * (16 - r)))
    return out + c_prev + c_n


def cts_decrypt(key: bytes, iv: bytes, data: bytes) -> bytes:
    n = len(data)
    if n < 16:
        raise ValueError("CTS 要求 >= 16 字节")
    r = n % 16
    if r == 0:
        if n >= 32:
            data = data[:-32] + data[-16:] + data[-32:-16]
        return _cbc_decrypt(key, iv, data)

    head_len = n - 16 - r
    head = data[:head_len]
    c_prev = data[head_len:head_len + 16]
    c_n = data[head_len + 16:]
    out = _cbc_decrypt(key, iv, head)
    c_prev_cipher_before = data[head_len - 16:head_len] if head_len else iv
    d1 = _xor(_aes_ecb_dec(key, c_prev), c_n + b"\x00" * (16 - r))
    p_n = d1[:r]
    c_star = c_n + d1[r:]
    p_prev = _xor(_aes_ecb_dec(key, c_star), c_prev_cipher_before)
    return out + p_prev + p_n


def cs1_to_cs3(blob: bytes) -> bytes:
    """OpenSSL enc -aes-*-cbc-cts 输出 CS1；Kerberos 要 CS3。"""
    r = len(blob) % 16
    return blob[r:] + blob[:r] if r else blob


# ---------------------------------------------------------------- 自检
def main(argv):
    bench = "--bench" in argv
    as_json = "--json" in argv

    print("== E01 MD4 vs RFC 1320 A.5 ==")
    vectors = [
        ("", "31d6cfe0d16ae931b73c59d7e0c089c0"),
        ("a", "bde52cb31de33e46245e05fbdbd6fb24"),
        ("abc", "a448017aaf21d8525fc10ae87aa6729d"),
        ("message digest", "d9130a8164549fe818874806e1c7014b"),
        ("abcdefghijklmnopqrstuvwxyz", "d79e1c308aa5bbcdeea8ed63df412da9"),
        ("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
         "043f8582f241db351ce627e153e7f0e4"),
        ("1234567890" * 8, "e33b4ddc9c38f2199c3e7b164fcc0536"),
    ]
    ok = 0
    for msg, want in vectors:
        if check("md4(%r)" % (msg[:26] + ("…" if len(msg) > 26 else "")),
                 md4(msg.encode()).hex(), want):
            ok += 1
    print("RESULT %d/%d vectors matched" % (ok, len(vectors)))

    print("\n== E02 NT hash = MD4(UTF-16LE(pw)) ==")
    check("NT('')", nt_hash("").hex().upper(), "31D6CFE0D16AE931B73C59D7E0C089C0")
    check("NT('password')", nt_hash("password").hex().upper(), "8846F7EAEE8FB117AD06BDD830B7586C")
    for pw in ("Passw0rd1234", "Passw0rd12345"):
        print("     NT(%-14r) = %s" % (pw, nt_hash(pw).hex().upper()))
    note("NT hash 长度恒为 16", all(len(nt_hash(p)) == 16 for p in ("", "a", "x" * 100)))

    print("\n== E03 RC4 vs RFC 6229 ==")
    check("rc4 key=0102030405 ks[0:16]",
          rc4_keystream(bytes.fromhex("0102030405"), 16).hex(),
          "b2396305f03dc027ccc3524a0a1118a8")
    check("rc4 key=0102030405 ks[16:32]",
          rc4_keystream(bytes.fromhex("0102030405"), 32)[16:].hex(),
          "6982944f18fc82d589c403a47a0d0919")

    print("\n== E04 RC4-HMAC (etype 23) ==")
    key = nt_hash("Passw0rd1234")
    for usage in (2, 3, 9):
        blob = rc4hmac_encrypt(key, usage, b"PA-DATA-BODY")
        note("usage=%-2d 密文 %d 字节（24+明文）" % (usage, len(blob)), len(blob) == 24 + len(b"PA-DATA-BODY"))
        check("usage=%-2d round-trip" % usage, rc4hmac_decrypt(key, usage, blob), b"PA-DATA-BODY")
    blob = bytearray(rc4hmac_encrypt(key, 2, b"PA-DATA-BODY"))
    blob[24] ^= 0x01
    try:
        rc4hmac_decrypt(key, 2, bytes(blob))
        note("篡改 1 bit 被检出", False)
    except ValueError as e:
        note("篡改 1 bit 被检出", True, str(e))
    try:
        rc4hmac_decrypt(key, 3, rc4hmac_encrypt(key, 2, b"PA-DATA-BODY"))
        note("wrong usage 被检出", False)
    except ValueError as e:
        note("wrong usage 被检出", True, str(e))

    print("\n== E05 PBKDF2 vs RFC 3962 附录 B ==")
    vectors = [
        ("iter=1    dkLen=16", "password", "ATHENA.MIT.EDUraeburn", 1, 16,
         "cdedb5281bb2f801565a1122b2563515"),
        ("iter=2    dkLen=16", "password", "ATHENA.MIT.EDUraeburn", 2, 16,
         "01dbee7f4a9e243e988b62c73cda935d"),
        ("iter=1200 dkLen=16", "password", "ATHENA.MIT.EDUraeburn", 1200, 16,
         "5c08eb61fdf71e4e4ec3cf6ba1f5512b"),
        ("iter=1200 dkLen=32", "password", "ATHENA.MIT.EDUraeburn", 1200, 32,
         "5c08eb61fdf71e4e4ec3cf6ba1f5512ba7e52ddbc5e5142f708a31e2e62b1e13"),
    ]
    n_ok = 0
    for name, pw, salt, it, dk, want in vectors:
        salt_b = salt if isinstance(salt, bytes) else salt.encode()
        got = hashlib.pbkdf2_hmac("sha1", pw.encode(), salt_b, it, dk).hex()
        if check(name, got, want):
            n_ok += 1
    print("RESULT %d/%d vectors matched" % (n_ok, len(vectors)))

    print("\n== E06 AES-CTS vs RFC 3962 附录 B（Kerberos = CS3）==")
    k = bytes.fromhex("636869636b656e207465726979616b69")   # "chicken teriyaki"
    iv = b"\x00" * 16
    vecs = [
        (b"I would like the General Gau's Chicken, please,",
         "97687268d6ecccc0c07b25e25ecfe584"
         "b3fffd940c16a18c1b5549d2f838029e"
         "39312523a78662d5be7fcbcc98ebf5"),
        (b"I would like the General Gau's Chicken, please, ",
         "97687268d6ecccc0c07b25e25ecfe584"
         "9dad8bbb96c4cdc03bc103e1a194bbd8"
         "39312523a78662d5be7fcbcc98ebf5a8"),
        (b"I would like the General Gau's Chicken, please, and wonton soup.",
         "97687268d6ecccc0c07b25e25ecfe584"
         "39312523a78662d5be7fcbcc98ebf5a8"
         "4807efe836ee89a526730dbc2f7bc840"
         "9dad8bbb96c4cdc03bc103e1a194bbd8"),
    ]
    cok = 0
    for pt, want in vecs:
        got = cts_encrypt(k, iv, pt).hex()
        if check("cts len=%-2d" % len(pt), got, want):
            cok += 1
        if check("cts len=%-2d round-trip" % len(pt), cts_decrypt(k, iv, bytes.fromhex(want)), pt):
            cok += 1
    print("RESULT %d/%d CTS 检查通过" % (cok, len(vecs) * 2))

    print("\n== E06b CTS 边界：长度 17..80 全往返 ==")
    ok_rt = sum(
        1 for L in range(17, 81)
        if cts_decrypt(k, iv, cts_encrypt(k, iv, bytes((i * 7 + L) & 0xFF for i in range(L))))
        == bytes((i * 7 + L) & 0xFF for i in range(L))
    )
    print("RESULT %d/64 lengths round-trip" % ok_rt)

    print("\n== E07 string2key（etype 18）==")
    salt_demo = "CORP.LOCAL" + "svc_sql"
    key18 = string2key("Passw0rd1234", "CORP.LOCAL", "svc_sql")
    print("salt        = %s  （realm||principal，无分隔符）" % salt_demo)
    print("salt hex    = %s" % salt_demo.encode().hex())
    print("etype18 key = %s" % key18.hex())
    note("s2k 输出 32 字节", len(key18) == 32)

    if bench:
        print("\n== E08 解释器 MD4 吞吐 ==")
        pw, n = "Passw0rd1234", 20000
        t0 = time.time()
        for i in range(n):
            md4((pw + str(i)).encode("utf-16-le"))
        dt = time.time() - t0
        rate = n / dt
        space = 36 ** 8
        print("python-MD4    : %.0f candidates/s（%d 次 / %.2fs）" % (rate, n, dt))
        print("36^8 = %.3e" % space)
        print("单核解释器    ≈ %.0f 天" % (space / rate / 86400))
        print("GPU 1e11/s    ≈ %.1f 秒" % (space / 1e11))
        note("bench", True, "%.0f/s" % rate)

    bad = [r for r in RESULTS if not r["ok"]]
    print("\n==== 汇总: %d 项检查, %d 项失败 ====" % (len(RESULTS), len(bad)))
    if as_json:
        print(json.dumps({"results": RESULTS, "fail": len(bad)}, ensure_ascii=False))
    return 0 if not bad else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
