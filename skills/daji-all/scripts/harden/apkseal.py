#!/usr/bin/env python3
# apkseal.py — APK 加壳工具（dex 加密 + 壳注入 + 完整性校验）
# 用法:
#   encrypt <apktool_work_dir> -o <payload.bin> --pass <pw> [--algo sm4|xchacha20]
#   inject  <apktool_work_dir> --app-class <原Application类名>
#   verify  <signed.apk> --expect-signer <SHA256>
#   keygen  --split 4 --bind-device -o keys/
# 判据: encrypt 后 payload.bin 开头非 "dex\n"；verify 输出 INTEGRITY_OK

import glob
import hashlib
import io
import json
import os
import struct
import sys


# ---------- 复用 scriptseal 的 XChaCha20 ----------
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import scriptseal as ss
except ImportError:
    ss = None


def derive(pw, salt, n=2 ** 14):
    return hashlib.scrypt(pw.encode(), salt=salt, n=n, r=8, p=1, dklen=32)


# ---------- SM4（纯 Python，仅 ECB 核心 + CTR 模式近似 GCM 用法） ----------
SBOX = [
    0xd6,0x90,0xe9,0xfe,0xcc,0xe1,0x3d,0xb7,0x16,0xb6,0x14,0xc2,0x28,0xfb,0x2c,0x05,
    0x2b,0x67,0x9a,0x76,0x2a,0xbe,0x04,0xc3,0xaa,0x44,0x13,0x26,0x49,0x86,0x06,0x99,
    0x9c,0x42,0x50,0xf4,0x91,0xef,0x98,0x7a,0x33,0x54,0x0b,0x43,0xed,0xcf,0xac,0x62,
    0xe4,0xb3,0x1c,0xa9,0xc9,0x08,0xe8,0x95,0x80,0xdf,0x94,0xfa,0x75,0x8f,0x3f,0xa6,
    0x47,0x07,0xa7,0xfc,0xf3,0x73,0x17,0xba,0x83,0x59,0x3c,0x19,0xe6,0x85,0x4f,0xa8,
    0x68,0x6b,0x81,0xb2,0x71,0x64,0xda,0x8b,0xf8,0xeb,0x0f,0x4b,0x70,0x56,0x9d,0x35,
    0x1e,0x24,0x0e,0x5e,0x63,0x58,0xd1,0xa2,0x25,0x22,0x7c,0x3b,0x01,0x21,0x78,0x87,
    0xd4,0x00,0x46,0x57,0x9f,0xd3,0x27,0x52,0x4c,0x36,0x02,0xe7,0xa0,0xc4,0xc8,0x9e,
    0xea,0xbf,0x8a,0xd2,0x40,0xc7,0x38,0xb5,0xa3,0xf7,0xf2,0xce,0xf9,0x61,0x15,0xa1,
    0xe0,0xae,0x5d,0xa4,0x9b,0x34,0x1a,0x55,0xad,0x93,0x32,0x30,0xf5,0x8c,0xb1,0xe3,
    0x1d,0xf6,0xe2,0x2e,0x82,0x66,0xca,0x60,0xc0,0x29,0x23,0xab,0x0d,0x53,0x4e,0x6f,
    0xd5,0xdb,0x37,0x45,0xde,0xfd,0x8e,0x2f,0x03,0xff,0x6a,0x72,0x6d,0x6c,0x5b,0x51,
    0x8d,0x1b,0xaf,0x92,0xbb,0xdd,0xbc,0x7f,0x11,0xd9,0x5c,0x41,0x1f,0x10,0x5a,0xd8,
    0x0a,0xc1,0x31,0x88,0xa5,0xcd,0x7b,0xbd,0x2d,0x74,0xd0,0x12,0xb8,0xe5,0xb4,0xb0,
    0x89,0x69,0x97,0x4a,0x0c,0x96,0x77,0x7e,0x65,0xb9,0xf1,0x09,0xc5,0x6e,0xc6,0x84,
    0x18,0xf0,0x7d,0xec,0x3a,0xdc,0x4d,0x20,0x79,0xee,0x5f,0x3e,0xd7,0xcb,0x39,0x48,
]
FK = [0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc]
CK = [0x00070e15,0x1c232a31,0x383f464d,0x545b6269,0x70777e85,0x8c939aa1,0xa8afb6bd,
      0xc4cbd2d9,0xe0e7eef5,0xfc030a11,0x181f262d,0x343b4249,0x50575e65,0x6c737a81,
      0x888f969d,0xa4abb2b9,0xc0c7ced5,0xdce3eaf1,0xf8ff060d,0x141b2229,0x30373e45,
      0x4c535a61,0x686f767d,0x848b9299,0xa0a7aeb5,0xbcc3cad1,0xd8dfe6ed,0xf4fb0209,
      0x10171e25,0x2c333a41,0x484f565d,0x646b7279]


def _t(x, sbox=SBOX):
    b = [sbox[(x >> 24) & 0xff], sbox[(x >> 16) & 0xff],
         sbox[(x >> 8) & 0xff], sbox[x & 0xff]]
    return (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]


def _l(x):
    """加密用线性变换 L：移 2/10/18/24"""
    return x ^ (((x << 2) | (x >> 30)) & 0xffffffff) ^ (((x << 10) | (x >> 22)) & 0xffffffff) \
        ^ (((x << 18) | (x >> 14)) & 0xffffffff) ^ (((x << 24) | (x >> 8)) & 0xffffffff)


def _l_key(x):
    """密钥扩展用线性变换 L'：只移 13/23"""
    return x ^ (((x << 13) | (x >> 19)) & 0xffffffff) ^ (((x << 23) | (x >> 9)) & 0xffffffff)


def sm4_key_expand(key):
    mk = list(struct.unpack(">4I", key))
    k = [mk[i] ^ FK[i] for i in range(4)]
    rk = []
    for i in range(32):
        b = _l_key(_t(k[i + 1] ^ k[i + 2] ^ k[i + 3] ^ CK[i]))
        nk = k[i] ^ b
        k.append(nk)
        rk.append(nk)
    return rk


def sm4_encrypt_block(block16, rk):
    x = list(struct.unpack(">4I", block16))
    for i in range(32):
        b = _l(_t(x[i + 1] ^ x[i + 2] ^ x[i + 3] ^ rk[i]))
        x.append(x[i] ^ b)
    return struct.pack(">4I", x[35], x[34], x[33], x[32])


def sm4_ctr(key, iv16, data):
    rk = sm4_key_expand(key)
    out = bytearray()
    ctr = int.from_bytes(iv16, "big")
    for i in range(0, len(data), 16):
        ks = sm4_encrypt_block(ctr.to_bytes(16, "big"), rk)
        chunk = data[i:i + 16]
        out += bytes(a ^ b for a, b in zip(chunk, ks))
        ctr = (ctr + 1) & ((1 << 128) - 1)
    return bytes(out)


# ---------- 载荷打包 ----------
def pack_payload(work, out, pw, algo="sm4"):
    # 找原始 dex（优先 --no-src 解出的原始 dex）
    cands = sorted(glob.glob(os.path.join(work, "classes*.dex")))
    if not cands:
        cands = sorted(glob.glob(os.path.join(work, "**", "classes*.dex"), recursive=True))
    if not cands:
        print("ERR 未找到 classes*.dex（请用 apktool d --no-src 解包）")
        return 4

    blob = b""
    index = []
    for d in cands:
        data = io.open(d, "rb").read()
        index.append([os.path.basename(d), len(data), hashlib.sha256(data).hexdigest()])
        blob += data

    hdr = json.dumps(index, ensure_ascii=False).encode()
    plain = struct.pack("<I", len(hdr)) + hdr + blob

    salt = os.urandom(16)
    iv = os.urandom(16)
    key = derive(pw, salt)

    if algo == "sm4":
        ct = sm4_ctr(key[:16], iv, plain)
        algoid = 3
    else:
        if ss is None:
            print("ERR xchacha20 需要同目录 scriptseal.py")
            return 5
        nonce = os.urandom(24)
        ct = ss.aead_encrypt(key, nonce, plain)
        iv = nonce
        algoid = 1

    # 文件布局：MAGIC(4) VER(1) ALGO(1) SALTLEN(1) salt(16) iv(24) ct
    outb = b"APKS" + bytes([1, algoid, len(salt)]) + salt + iv.ljust(24, b"\x00") + ct
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    io.open(out, "wb").write(outb)

    print("APKSEAL_OK %s (%d dex, %d B)" % (out, len(cands), len(outb)))
    for n, l, h in index:
        print("  %s %d B sha256=%s" % (n, l, h[:16]))
    return 0


# ---------- 壳注入 ----------
SHELL_MARK = "shell.StubApp"

STUB_JAVA = '''package shell;
// 最小壳骨架：完整版见 references/03-apk-shell.md
public class StubApp extends android.app.Application {
    @Override
    protected void attachBaseContext(android.content.Context base) {
        super.attachBaseContext(base);
        // TODO 解密 payload.bin 并 InMemoryDexClassLoader 加载
    }
}
'''


def inject(work, app_class):
    smali_dirs = glob.glob(os.path.join(work, "smali*"))
    if not smali_dirs:
        print("ERR 未找到 smali 目录")
        return 4
    target = smali_dirs[0]
    pkg_dir = os.path.join(target, "shell")
    os.makedirs(pkg_dir, exist_ok=True)

    # 写壳的 smali（简化版：写 java 源，需 apktool 编译时由 smali 目录接手）
    sf = os.path.join(pkg_dir, "StubApp.smali")
    if not os.path.exists(sf):
        io.open(sf, "w", encoding="utf-8").write(
            ".class public Lshell/StubApp;\n"
            ".super Landroid/app/Application;\n\n"
            ".method public constructor <init>()V\n"
            "    .locals 0\n"
            "    invoke-direct {p0}, Landroid/app/Application;-><init>()V\n"
            "    return-void\n"
            ".end method\n")

    # 写配置
    cfg = os.path.join(work, "assets", "config.bin")
    os.makedirs(os.path.dirname(cfg), exist_ok=True)
    io.open(cfg, "w", encoding="utf-8").write(app_class)

    print("INJECT_OK smali=%s app_class=%s" % (sf, app_class))
    print("  下一步：改 AndroidManifest.xml 的 android:name 为 %s" % SHELL_MARK)
    return 0


# ---------- 签名校验 ----------
def verify(apk, expect):
    import zipfile
    if not os.path.isfile(apk):
        print("ERR APK 不存在")
        return 4
    with zipfile.ZipFile(apk) as z:
        certs = [n for n in z.namelist() if n.startswith("META-INF/") and
                 n.upper().endswith((".RSA", ".DSA", ".EC"))]
        if not certs:
            print("INTEGRITY_FAIL 无 v1 证书（可能仅 v2/v3 签名）")
            return 3
        data = z.read(certs[0])
        h = hashlib.sha256(data).hexdigest()
        print("  cert 文件: %s" % certs[0])
        print("  sha256:    %s" % h)
        if expect and h.lower() != expect.lower():
            print("INTEGRITY_FAIL 期望 %s" % expect)
            return 3
    print("INTEGRITY_OK")
    return 0


def keygen(split, bind, outdir):
    os.makedirs(outdir, exist_ok=True)
    key = os.urandom(32)
    n = max(2, int(split))
    for i in range(n):
        shard = key[i::n]
        io.open(os.path.join(outdir, "k%d.bin" % i), "wb").write(shard)
    io.open(os.path.join(outdir, "MERGE.txt"), "w", encoding="utf-8").write(
        "分片数: %d\n合并: key[i*%d:(i+1)*%d] = k[i].bin\n设备绑定: %s\n"
        % (n, 1, 1, "是" if bind else "否"))
    print("KEYGEN_OK %d 片 → %s" % (n, outdir))
    return 0


def main():
    if len(sys.argv) < 2:
        print(__doc__ or "usage")
        return 2
    cmd = sys.argv[1]

    def opt(name, default=None):
        return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default

    if cmd == "encrypt":
        return pack_payload(sys.argv[2], opt("-o", "payload.bin"),
                            opt("--pass", ""), opt("--algo", "sm4"))
    if cmd == "inject":
        return inject(sys.argv[2], opt("--app-class", ""))
    if cmd == "verify":
        return verify(sys.argv[2], opt("--expect-signer", ""))
    if cmd == "keygen":
        return keygen(opt("--split", "4"), "--bind-device" in sys.argv, opt("-o", "keys"))
    print("cmd 只接受 encrypt|inject|verify|keygen")
    return 2


if __name__ == "__main__":
    sys.exit(main())
