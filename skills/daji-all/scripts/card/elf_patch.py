#!/usr/bin/env python3
"""elf_patch.py — 卡密样本补丁工具

用法:
  # 查看（不写入）
  python3 elf_patch.py f.bin --vaddr 0x1234 --show
  # 按虚拟地址写字节
  python3 elf_patch.py f.bin --vaddr 0x1234 --bytes 20008052C0035FD6 -o out.bin
  # 按文件偏移写
  python3 elf_patch.py f.bin --offset 0x1234 --bytes 1F2003D5 -o out.bin
  # 用模板（自动按架构选指令）
  python3 elf_patch.py f.bin --vaddr 0x1234 --template ret1 -o out.bin
  python3 elf_patch.py f.bin --vaddr 0x1234 --template nop -o out.bin
  python3 elf_patch.py f.bin --vaddr 0x1234 --template forceok -o out.bin

模板:
  nop       空操作
  ret       直接返回（返回值不变）
  ret0      返回 0（通常=成功）
  ret1      返回 1（通常=成功）
  retm1     返回 -1
  forceok   函数体替换为"立即返回成功"
"""
import sys, os, struct, argparse, shutil

try:
    from elftools.elf.elffile import ELFFile
    HAVE_ELF = True
except Exception:
    HAVE_ELF = False

# ---- 指令字节表 ----------------------------------------------------------
TEMPLATES = {
    # aarch64
    ("aarch64", "nop"):     "1F2003D5",
    ("aarch64", "ret"):     "C0035FD6",
    ("aarch64", "ret0"):    "00008052C0035FD6",
    ("aarch64", "ret1"):    "20008052C0035FD6",
    ("aarch64", "retm1"):   "00008012C0035FD6",
    ("aarch64", "forceok"): "20008052C0035FD6",
    # x86_64
    ("x86_64", "nop"):      "90",
    ("x86_64", "ret"):      "C3",
    ("x86_64", "ret0"):     "31C0C3",
    ("x86_64", "ret1"):     "B801000000C3",
    ("x86_64", "retm1"):    "B8FFFFFFFFC3",
    ("x86_64", "forceok"):  "B801000000C3",
    # x86
    ("x86", "nop"):         "90",
    ("x86", "ret0"):        "31C0C3",
    ("x86", "ret1"):        "B801000000C3",
}

MACHINE = {
    183: "aarch64", 62: "x86_64", 3: "x86", 40: "arm",
    "EM_AARCH64": "aarch64", "EM_X86_64": "x86_64",
    "EM_386": "x86", "EM_ARM": "arm",
}


def elf_info(path):
    if not HAVE_ELF:
        return None, []
    secs = []
    with open(path, "rb") as f:
        e = ELFFile(f)
        raw = e["e_machine"]
        arch = MACHINE.get(raw, str(raw))
        for s in e.iter_sections():
            secs.append({"name": s.name, "addr": s["sh_addr"],
                         "off": s["sh_offset"], "size": s["sh_size"]})
    return arch, secs


def v2o(secs, vaddr):
    for s in secs:
        if s["addr"] and s["size"] and s["addr"] <= vaddr < s["addr"] + s["size"]:
            return s["off"] + (vaddr - s["addr"]), s["name"]
    return None, None


def hexdump(b):
    return " ".join(f"{x:02X}" for x in b)


def guess_insn_arch(path):
    arch, _ = elf_info(path)
    return arch or "unknown"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path")
    ap.add_argument("--offset", type=lambda x: int(x, 0))
    ap.add_argument("--vaddr", type=lambda x: int(x, 0))
    ap.add_argument("--bytes", dest="hexbytes")
    ap.add_argument("--hex", dest="hexbytes")
    ap.add_argument("--template")
    ap.add_argument("--show", action="store_true", help="只显示，不写")
    ap.add_argument("-o", "--out")
    ap.add_argument("--no-backup", action="store_true")
    ap.add_argument("--len", type=int, default=None, help="显示/写入长度")
    a = ap.parse_args()

    if not os.path.isfile(a.path):
        sys.exit(f"文件不存在: {a.path}")

    data = bytearray(open(a.path, "rb").read())
    arch, secs = elf_info(a.path)
    print(f"[i] 架构: {arch}   大小: {len(data):,}")

    # 计算目标偏移
    off = None
    if a.offset is not None:
        off = a.offset
    elif a.vaddr is not None:
        if not secs:
            sys.exit("[!] 无 pyelftools，无法换算 vaddr，请用 --offset")
        off, secname = v2o(secs, a.vaddr)
        if off is None:
            sys.exit(f"[!] vaddr {a.vaddr:#x} 不在任何段内")
        print(f"[i] vaddr {a.vaddr:#x} -> offset {off:#x} (段 {secname})")

    # 生成新字节
    new = None
    if a.template:
        key = (arch, a.template)
        if key not in TEMPLATES:
            avail = sorted(k[1] for k in TEMPLATES if k[0] == arch)
            sys.exit(f"[!] 模板 {a.template} 不支持架构 {arch}；可用: {avail}")
        new = bytes.fromhex(TEMPLATES[key])
        print(f"[i] 模板 {a.template} ({arch}) -> {hexdump(new)}")
    elif a.hexbytes:
        try:
            new = bytes.fromhex(a.hexbytes.replace(" ", "").replace("0x", ""))
        except ValueError as e:
            sys.exit(f"[!] 字节串非法: {e}")
    elif a.show:
        n = a.len or 32
        print(f"[原字节] offset {off:#x}: {hexdump(data[off:off+n])}")
        print(f"[ascii ] {''.join(chr(c) if 32<=c<127 else '.' for c in data[off:off+n])}")
        # 尝试用 capstone 反汇编
        try:
            import capstone
            cs = capstone.Cs(capstone.CS_ARCH_ARM64 if arch == "aarch64" else capstone.CS_ARCH_X86,
                             capstone.CS_MODE_ARM if arch == "aarch64" else capstone.CS_MODE_64)
            for ins in cs.disasm(bytes(data[off:off+n]), a.vaddr or off):
                print(f"  {ins.address:#x}: {ins.mnemonic:8s} {ins.op_str}")
        except Exception:
            pass
        return
    else:
        sys.exit("需要 --bytes / --template / --show 之一")

    if off is None:
        sys.exit("需要 --offset 或 --vaddr")

    if a.show:
        print(f"[原] {hexdump(data[off:off+len(new)])}")
        print(f"[新] {hexdump(new)}")
        return

    old = bytes(data[off:off + len(new)])
    print(f"[原] {hexdump(old)}")
    print(f"[新] {hexdump(new)}")
    if old == new:
        print("[=] 字节相同，无需修改")
        return

    data[off:off + len(new)] = new
    out = a.out or (a.path + ".patched")
    if out == a.path and not a.no_backup:
        shutil.copy2(a.path, a.path + ".bak")
        print(f"[i] 已备份: {a.path}.bak")
    with open(out, "wb") as f:
        f.write(data)
    print(f"[+] 已写入: {out}  (改了 {len(new)} 字节)")
    print("[i] 自检: file out.bin && readelf -h out.bin | head -5")
    print("[i] 反汇编复核: r2 -q -c \"pd 6 @ %#x\" out.bin" % (a.vaddr if a.vaddr else off))


if __name__ == "__main__":
    main()
