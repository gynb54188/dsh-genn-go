#!/usr/bin/env python3
# soharden.py — SO 加固工具（段加密 + strip + 符号隐藏）
# 用法:
#   encrypt <lib.so> -o <lib_sealed.so> --pass <pw> [--sections .text,.rodata]
#   strip   <lib.so> [-o <out.so>]
#   info    <lib.so>
# 判据: info 显示加密段；encrypt 后原字符串不可见

import io
import os
import struct
import sys


# ---------- ELF 解析（arm64 / 通用 64 位） ----------
class ELF:
    def __init__(self, data):
        self.d = bytearray(data)
        if self.d[:4] != b"\x7fELF":
            raise ValueError("不是 ELF")
        self.is64 = self.d[4] == 2
        self.endian = "<" if self.d[5] == 1 else ">"
        if not self.is64:
            raise ValueError("仅支持 64 位 ELF")
        # e_shoff(40) e_shentsize(58) e_shnum(60) e_shstrndx(62)
        self.shoff = struct.unpack_from(self.endian + "Q", self.d, 0x28)[0]
        self.shentsize = struct.unpack_from(self.endian + "H", self.d, 0x3A)[0]
        self.shnum = struct.unpack_from(self.endian + "H", self.d, 0x3C)[0]
        self.shstrndx = struct.unpack_from(self.endian + "H", self.d, 0x3E)[0]

    def section_headers(self):
        out = []
        for i in range(self.shnum):
            off = self.shoff + i * self.shentsize
            name, typ = struct.unpack_from(self.endian + "II", self.d, off)
            flags, addr, offset, size = struct.unpack_from(self.endian + "QQQQ", self.d, off + 8)
            out.append({"idx": i, "name_off": name, "type": typ, "flags": flags,
                        "addr": addr, "offset": offset, "size": size, "hdr_off": off})
        return out

    def shstrtab(self):
        secs = self.section_headers()
        if self.shstrndx >= len(secs):
            return b""
        s = secs[self.shstrndx]
        return bytes(self.d[s["offset"]:s["offset"] + s["size"]])

    def section_name(self, s, strtab):
        n = strtab[s["name_off"]:]
        end = n.find(b"\x00")
        return n[:end].decode("utf-8", "replace") if end >= 0 else ""

    def find(self, want):
        strtab = self.shstrtab()
        for s in self.section_headers():
            if self.section_name(s, strtab) == want:
                return s
        return None


# ---------- 加密 ----------
def derive(pw, salt, n=2 ** 14):
    import hashlib
    return hashlib.scrypt(pw.encode(), salt=salt, n=n, r=8, p=1, dklen=32)


def xchacha20(key, nonce, data):
    """复用 scriptseal 的实现"""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import scriptseal as ss
    return ss.chacha20(key, nonce, data)


# 绝不能碰的段
FORBIDDEN = {".dynamic", ".dynsym", ".dynstr", ".rela.dyn", ".rela.plt",
             ".hash", ".gnu.hash", ".gnu.version", ".gnu.version_r",
             ".interp", ".note", ".eh_frame", ".eh_frame_hdr"}


def encrypt(src, dst, pw, sections):
    raw = io.open(src, "rb").read()
    elf = ELF(raw)
    out = bytearray(raw)

    bad = [s for s in sections if s in FORBIDDEN]
    if bad:
        print("ERR 拒绝加密关键段: %s" % ", ".join(bad))
        return 4

    salt = os.urandom(16)
    key = derive(pw, salt)
    manifest = []

    for name in sections:
        sec = elf.find(name)
        if sec is None:
            print("  WARN 段 %s 不存在，跳过" % name)
            continue
        off, size = sec["offset"], sec["size"]
        if size == 0:
            continue
        nonce = os.urandom(24)
        plain = bytes(out[off:off + size])
        ct = xchacha20(key, nonce, plain)
        out[off:off + size] = ct
        manifest.append({"name": name, "addr": sec["addr"], "size": size,
                         "nonce": nonce.hex()})
        print("  %-10s off=0x%x size=0x%x 已加密" % (name, off, size))

    # 把 manifest 追加到文件尾（运行时读取）
    import json
    blob = json.dumps({"salt": salt.hex(), "segs": manifest}).encode()
    out += b"SOHD" + struct.pack("<I", len(blob)) + blob

    io.open(dst, "wb").write(out)
    print("SOHARDEN_OK %s (%d 段)" % (dst, len(manifest)))
    return 0


def strip(src, dst=None):
    """去掉 .symtab/.debug* 等非必需段（手写实现，不依赖 strip 命令）"""
    raw = io.open(src, "rb").read()
    elf = ELF(raw)
    if elf.shoff == 0 or elf.shnum == 0:
        print("已有 no section header，跳过")
        return 0

    strtab = elf.shstrtab()
    keep_names = {".text", ".rodata", ".data", ".bss", ".dynamic", ".dynsym",
                  ".dynstr", ".rela.dyn", ".rela.plt", ".hash", ".gnu.hash",
                  ".gnu.version", ".gnu.version_r", ".interp", ".note.android.ident",
                  ".note.gnu.build-id", ".eh_frame", ".eh_frame_hdr", ".init_array",
                  ".fini_array", ".shstrtab"}
    removed = 0
    for s in elf.section_headers():
        nm = elf.section_name(s, strtab)
        if nm and nm not in keep_names and not nm.startswith(".note"):
            if nm in (".symtab", ".strtab") or nm.startswith(".debug"):
                # 把 size 置 0（不重构文件，避免破坏偏移）
                struct.pack_into(elf.endian + "Q", elf.d, s["hdr_off"] + 32, 0)
                struct.pack_into(elf.endian + "I", elf.d, s["hdr_off"] + 4, 0)  # type=NULL
                removed += 1
                print("  移除 %s" % nm)
    io.open(dst or src, "wb").write(elf.d)
    print("STRIP_OK removed=%d" % removed)
    return 0


def info(src):
    raw = io.open(src, "rb").read()
    elf = ELF(raw)
    strtab = elf.shstrtab()
    print("%-18s %-12s %-12s %s" % ("name", "addr", "size", "offset"))
    for s in elf.section_headers():
        nm = elf.section_name(s, strtab)
        if not nm:
            continue
        print("%-18s 0x%-10x 0x%-10x 0x%x" % (nm, s["addr"], s["size"], s["offset"]))
    # 是否已被本工具加密
    if b"SOHD" in raw:
        print("\n已被 soharden 加密（尾部有 SOHD manifest）")
    print("INFO_OK")
    return 0


def main():
    if len(sys.argv) < 3:
        print(__doc__ or "usage")
        return 2
    cmd, src = sys.argv[1], sys.argv[2]

    def opt(n, d=None):
        return sys.argv[sys.argv.index(n) + 1] if n in sys.argv else d

    if cmd == "encrypt":
        secs = opt("--sections", ".text,.rodata").split(",")
        return encrypt(src, opt("-o", src + ".sealed"), opt("--pass", ""), [s.strip() for s in secs])
    if cmd == "strip":
        return strip(src, opt("-o"))
    if cmd == "info":
        return info(src)
    print("cmd 只接受 encrypt|strip|info")
    return 2


if __name__ == "__main__":
    sys.exit(main())
