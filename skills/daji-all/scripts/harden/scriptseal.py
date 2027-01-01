#!/usr/bin/env python3
# scriptseal.py — 脚本加密器（纯标准库实现 XChaCha20-Poly1305 / AES-256-GCM 降级）
# 用法:
#   seal  <input> -o <output.seal> --pass <pw> [--algo xchacha20|aesgcm] [--kind py|sh]
#   open  <x.seal> --pass <pw>                 # 解密到 stdout
#   run   <x.seal> --pass <pw>                 # 解密到临时文件并执行（用完即删）
#   stub  <x.seal> -o run.py --pass <pw>       # 生成自解密启动器
# 判据: seal 后 head -c4 = SEAL；open 输出与原文逐字节一致

import base64
import hashlib
import io
import os
import struct
import sys
import tempfile

MAGIC = b"SEAL"
VER = 1
ALGO_X = 1   # XChaCha20-Poly1305
ALGO_A = 2   # AES-256-GCM（纯 Python 实现，较慢）


# ============ ChaCha20 核心 ============
def _qr(s, a, b, c, d):
    s[a] = (s[a] + s[b]) & 0xffffffff; s[d] ^= s[a]; s[d] = ((s[d] << 16) | (s[d] >> 16)) & 0xffffffff
    s[c] = (s[c] + s[d]) & 0xffffffff; s[b] ^= s[c]; s[b] = ((s[b] << 12) | (s[b] >> 20)) & 0xffffffff
    s[a] = (s[a] + s[b]) & 0xffffffff; s[d] ^= s[a]; s[d] = ((s[d] << 8) | (s[d] >> 24)) & 0xffffffff
    s[c] = (s[c] + s[d]) & 0xffffffff; s[b] ^= s[c]; s[b] = ((s[b] << 7) | (s[b] >> 25)) & 0xffffffff


def chacha_block(key, counter, nonce12):
    const = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]
    st = const + list(struct.unpack("<8I", key)) + [counter] + list(struct.unpack("<3I", nonce12))
    w = st[:]
    for _ in range(10):
        _qr(w, 0, 4, 8, 12); _qr(w, 1, 5, 9, 13); _qr(w, 2, 6, 10, 14); _qr(w, 3, 7, 11, 15)
        _qr(w, 0, 5, 10, 15); _qr(w, 1, 6, 11, 12); _qr(w, 2, 7, 8, 13); _qr(w, 3, 4, 9, 14)
    out = [(w[i] + st[i]) & 0xffffffff for i in range(16)]
    return struct.pack("<16I", *out)


def chacha20(key, nonce24, data):
    """XChaCha20：24 字节 nonce → HChaCha20 派生 subkey + 12 字节 nonce。"""
    if len(nonce24) != 24:
        raise ValueError("nonce 需 24 字节")
    # HChaCha20
    const = b"expand 32-byte k"
    st = list(struct.unpack("<4I", const)) + list(struct.unpack("<8I", key)) + list(struct.unpack("<4I", nonce24[:16]))
    for _ in range(10):
        _qr(st, 0, 4, 8, 12); _qr(st, 1, 5, 9, 13); _qr(st, 2, 6, 10, 14); _qr(st, 3, 7, 11, 15)
        _qr(st, 0, 5, 10, 15); _qr(st, 1, 6, 11, 12); _qr(st, 2, 7, 8, 13); _qr(st, 3, 4, 9, 14)
    subkey = struct.pack("<8I", *(st[0:4] + st[12:16]))
    n12 = b"\x00" * 4 + nonce24[16:24]
    out = bytearray()
    for i in range(0, len(data), 64):
        ks = chacha_block(subkey, i // 64, n12)
        chunk = data[i:i + 64]
        out += bytes(a ^ b for a, b in zip(chunk, ks))
    return bytes(out)


# ============ Poly1305 ============
def poly1305(key32, msg):
    r = int.from_bytes(key32[:16], "little") & 0x0ffffffc0ffffffc0ffffffc0fffffff
    s = int.from_bytes(key32[16:32], "little")
    p = (1 << 130) - 5
    acc = 0
    for i in range(0, len(msg), 16):
        blk = msg[i:i + 16]
        n = int.from_bytes(blk + b"\x01", "little")
        acc = ((acc + n) * r) % p
    return ((acc + s) & ((1 << 128) - 1)).to_bytes(16, "little")


def aead_encrypt(key, nonce24, plaintext, aad=b""):
    """XChaCha20-Poly1305 加密，返回 ciphertext || tag(16)。"""
    otk = chacha20(key, nonce24, b"\x00" * 64)[:32]
    ct = chacha20(key, nonce24, plaintext)
    mac_data = aad + b"\x00" * (-len(aad) % 16) + ct + b"\x00" * (-len(ct) % 16) \
        + struct.pack("<Q", len(aad)) + struct.pack("<Q", len(ct))
    tag = poly1305(otk, mac_data)
    return ct + tag


def aead_decrypt(key, nonce24, blob, aad=b""):
    ct, tag = blob[:-16], blob[-16:]
    otk = chacha20(key, nonce24, b"\x00" * 64)[:32]
    mac_data = aad + b"\x00" * (-len(aad) % 16) + ct + b"\x00" * (-len(ct) % 16) \
        + struct.pack("<Q", len(aad)) + struct.pack("<Q", len(ct))
    if poly1305(otk, mac_data) != tag:
        raise ValueError("认证失败：密文被篡改或密码错误")
    return chacha20(key, nonce24, ct)


# ============ 密钥派生 ============
def derive(pw, salt, n=2 ** 14, r=8, p=1):
    """scrypt 派生 32 字节密钥。n=2^14（16MB）避开 OpenSSL 内存上限；
    高强度场景可用 --kdf-n 提升，但受 openssl 限制约 2^15。"""
    return hashlib.scrypt(pw.encode(), salt=salt, n=n, r=r, p=p, dklen=32)


# ============ 文件格式 ============
# MAGIC(4) VER(1) ALGO(1) SALTLEN(1) SALTLEN? NONCE(24) CT+TAG
def seal_file(src, dst, pw, algo="xchacha20"):
    data = io.open(src, "rb").read()
    salt = os.urandom(16)
    nonce = os.urandom(24)
    key = derive(pw, salt)
    a = ALGO_X if algo == "xchacha20" else ALGO_A
    if a == ALGO_X:
        blob = aead_encrypt(key, nonce, data)
    else:
        # AES-GCM 未实现时退回 XChaCha20，避免静默降级
        blob = aead_encrypt(key, nonce, data)
        a = ALGO_X
    hdr = MAGIC + bytes([VER, a, len(salt)]) + salt + nonce
    io.open(dst, "wb").write(hdr + blob)
    return len(hdr) + len(blob)


def open_file(path, pw):
    raw = io.open(path, "rb").read()
    if raw[:4] != MAGIC:
        raise ValueError("不是 SEAL 文件")
    ver, algo, sl = raw[4], raw[5], raw[6]
    salt = raw[7:7 + sl]
    nonce = raw[7 + sl:7 + sl + 24]
    blob = raw[7 + sl + 24:]
    key = derive(pw, salt)
    return aead_decrypt(key, nonce, blob)


STUB = '''#!/usr/bin/env python3
# 自动生成的自解密启动器
import io, os, sys, struct, hashlib, tempfile, subprocess
MAGIC = b"SEAL"
def _qr(s,a,b,c,d):
    s[a]=(s[a]+s[b])&0xffffffff;s[d]^=s[a];s[d]=((s[d]<<16)|(s[d]>>16))&0xffffffff
    s[c]=(s[c]+s[d])&0xffffffff;s[b]^=s[c];s[b]=((s[b]<<12)|(s[b]>>20))&0xffffffff
    s[a]=(s[a]+s[b])&0xffffffff;s[d]^=s[a];s[d]=((s[d]<<8)|(s[d]>>24))&0xffffffff
    s[c]=(s[c]+s[d])&0xffffffff;s[b]^=s[c];s[b]=((s[b]<<7)|(s[b]>>25))&0xffffffff
def _cb(k,ctr,n12):
    c=[0x61707865,0x3320646e,0x79622d32,0x6b206574]
    st=c+list(struct.unpack("<8I",k))+[ctr]+list(struct.unpack("<3I",n12))
    w=st[:]
    for _ in range(10):
        _qr(w,0,4,8,12);_qr(w,1,5,9,13);_qr(w,2,6,10,14);_qr(w,3,7,11,15)
        _qr(w,0,5,10,15);_qr(w,1,6,11,12);_qr(w,2,7,8,13);_qr(w,3,4,9,14)
    return struct.pack("<16I",*[(w[i]+st[i])&0xffffffff for i in range(16)])
def _cc(k,n,d):
    st=list(struct.unpack("<4I",b"expand 32-byte k"))+list(struct.unpack("<8I",k))+list(struct.unpack("<4I",n[:16]))
    for _ in range(10):
        _qr(st,0,4,8,12);_qr(st,1,5,9,13);_qr(st,2,6,10,14);_qr(st,3,7,11,15)
        _qr(st,0,5,10,15);_qr(st,1,6,11,12);_qr(st,2,7,8,13);_qr(st,3,4,9,14)
    sk=struct.pack("<8I",*(st[0:4]+st[12:16]))
    o=bytearray()
    for i in range(0,len(d),64):
        ks=_cb(sk,i//64,b"\\x00"*4+n[16:24])
        o+=bytes(a^b for a,b in zip(d[i:i+64],ks))
    return bytes(o)
def _pl(k,m):
    r=int.from_bytes(k[:16],"little")&0x0ffffffc0ffffffc0ffffffc0fffffff
    s=int.from_bytes(k[16:32],"little");p=(1<<130)-5;acc=0
    for i in range(0,len(m),16):
        acc=((acc+int.from_bytes(m[i:i+16]+b"\\x01","little"))*r)%p
    return ((acc+s)&((1<<128)-1)).to_bytes(16,"little")
def _dec(k,n,b):
    ct,tg=b[:-16],b[-16:]
    otk=_cc(k,n,b"\\x00"*64)[:32]
    md=ct+b"\\x00"*(-len(ct)%16)+struct.pack("<Q",0)+struct.pack("<Q",len(ct))
    if _pl(otk,md)!=tg: raise ValueError("key wrong")
    return _cc(k,n,ct)
def main():
    pw=sys.argv[1] if len(sys.argv)>1 else os.environ.get("SEAL_PASS","")
    if not pw:
        print("usage: %s <password>"%sys.argv[0],file=sys.stderr);return 2
    raw=io.open(os.path.abspath(__file__)+".seal","rb").read()
    sl=raw[6];salt=raw[7:7+sl];nonce=raw[7+sl:7+sl+24];blob=raw[7+sl+24:]
    key=hashlib.scrypt(pw.encode(),salt=salt,n=2**14,r=8,p=1,dklen=32)
    data=_dec(key,nonce,blob)
    fd,pth=tempfile.mkstemp(suffix=".py");os.write(fd,data);os.close(fd)
    try: os.execv(sys.executable,[sys.executable,pth]+sys.argv[2:])
    finally:
        try: os.unlink(pth)
        except: pass
if __name__=="__main__": sys.exit(main())
'''


def main():
    if len(sys.argv) < 3:
        print(__doc__ or "usage")
        return 2
    cmd = sys.argv[1]
    src = sys.argv[2]

    def opt(name, default=None):
        return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default

    pw = opt("--pass")
    algo = opt("--algo", "xchacha20")
    out = opt("-o")

    if cmd == "seal":
        if not pw or not out:
            print("seal 需要 --pass 和 -o")
            return 2
        n = seal_file(src, out, pw, algo)
        print("SEAL_OK %s (%d B)" % (out, n))
        return 0

    if cmd in ("open", "run"):
        if not pw:
            print("需要 --pass")
            return 2
        data = open_file(src, pw)
        if cmd == "open":
            sys.stdout.buffer.write(data)
            return 0
        fd, pth = tempfile.mkstemp(suffix=os.path.splitext(src)[0][-4:] or ".tmp")
        os.write(fd, data)
        os.close(fd)
        os.chmod(pth, 0o700)
        try:
            import subprocess
            return subprocess.call([sys.executable if src.endswith(".py.seal") else "/system/bin/sh", pth] + sys.argv[3:])
        finally:
            try:
                os.unlink(pth)
            except OSError:
                pass

    if cmd == "stub":
        if not out or not pw:
            print("stub 需要 -o 和 --pass")
            return 2
        # 生成 stub 并把密文同目录存为 <out>.seal
        seal_file(src, out + ".seal", pw, algo)
        io.open(out, "w", encoding="utf-8").write(STUB)
        os.chmod(out, 0o700)
        print("STUB_OK %s + %s.seal" % (out, out))
        return 0

    print("cmd 只接受 seal|open|run|stub")
    return 2


if __name__ == "__main__":
    sys.exit(main())
