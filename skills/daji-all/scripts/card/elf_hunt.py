#!/usr/bin/env python3
"""elf_hunt.py — 卡密样本静态扫描器

用法:
  python3 elf_hunt.py sample.bin                 # 总览
  python3 elf_hunt.py sample.bin --entropy       # 熵图
  python3 elf_hunt.py sample.bin --initarray     # init_array 真实地址
  python3 elf_hunt.py sample.bin --find "卡密"    # 搜字符串，给 offset/vaddr
  python3 elf_hunt.py sample.bin --wide          # 宽字符中文扫描
  python3 elf_hunt.py sample.bin --payloads      # 高熵区间（载荷候选）
"""
import sys, re, math, argparse, collections, struct

try:
    from elftools.elf.elffile import ELFFile
    HAVE_ELF = True
except Exception:
    HAVE_ELF = False


def entropy(b):
    if not b:
        return 0.0
    c = collections.Counter(b)
    n = len(b)
    return -sum(v / n * math.log2(v / n) for v in c.values())


def printable_ratio(b):
    if not b:
        return 0.0
    return sum(1 for x in b if 32 <= x < 127 or x in (9, 10, 13)) / len(b)


def load(path):
    return open(path, "rb").read()


def sections(path):
    if not HAVE_ELF:
        return []
    out = []
    with open(path, "rb") as f:
        e = ELFFile(f)
        for s in e.iter_sections():
            out.append({
                "name": s.name,
                "addr": s["sh_addr"],
                "off": s["sh_offset"],
                "size": s["sh_size"],
                "type": s["sh_type"],
            })
    return out


def vaddr_to_off(secs, vaddr):
    for s in secs:
        if s["addr"] and s["size"] and s["addr"] <= vaddr < s["addr"] + s["size"]:
            return s["off"] + (vaddr - s["addr"]), s["name"]
    return None, None


def off_to_vaddr(secs, off):
    for s in secs:
        if s["size"] and s["off"] <= off < s["off"] + s["size"]:
            return s["addr"] + (off - s["off"]), s["name"]
    return None, None


def cmd_overview(path):
    d = load(path)
    print(f"文件: {path}")
    print(f"大小: {len(d):,} 字节  整体熵: {entropy(d):.2f}")
    secs = sections(path)
    if not secs:
        print("(未安装 pyelftools，跳过段分析)")
        return
    print("\n%-22s %12s %12s %6s %s" % ("区", "vaddr", "size", "熵", "可打印率"))
    print("-" * 72)
    for s in secs:
        if s["size"] == 0:
            continue
        b = d[s["off"]:s["off"] + s["size"]]
        print("%-22s %#12x %12d %6.2f %5.2f" % (
            s["name"][:22], s["addr"], s["size"], entropy(b), printable_ratio(b)))

    text = next((s for s in secs if s["name"] == ".text"), None)
    ro = next((s for s in secs if s["name"] == ".rodata"), None)
    if text and ro and text["size"]:
        ratio = ro["size"] / text["size"]
        print(f"\n[判读] .rodata/.text = {ratio:.1f}")
        if ratio > 5 and entropy(d[ro["off"]:ro["off"] + ro["size"]]) > 7.5:
            print("       代码小、数据大且高熵 → 加密载荷加载器，真正的业务在载荷里")

    # 危险导入
    try:
        with open(path, "rb") as f:
            e = ELFFile(f)
            syms = set()
            for secname in (".dynsym", ".symtab"):
                sec = e.get_section_by_name(secname)
                if not sec:
                    continue
                for sym in sec.iter_symbols():
                    if sym["st_shndx"] == "SHN_UNDEF" and sym.name:
                        syms.add(sym.name.split("@")[0])
    except Exception:
        syms = set()
    groups = {
        "网络": r"socket|connect|send|recv|gethost|select",
        "加载器": r"dlopen|dlsym|android_dlopen",
        "进程": r"fork|exec|system|waitpid|pipe",
        "解压加密": r"uncompress|inflate|md5|sha|aes",
        "反调试": r"ptrace|prctl",
        "属性": r"system_property|getauxval",
    }
    print("\n导入能力:")
    for g, pat in groups.items():
        hit = sorted(x for x in syms if re.search(pat, x))
        if hit:
            print(f"  {g:6s}: {' '.join(hit[:12])}")


def cmd_entropy(path, block=65536):
    d = load(path)
    print(f"{'offset':>10} {'vaddr':>12} {'熵':>5} {'可打印':>7}  图")
    secs = sections(path)
    for i in range(0, len(d), block):
        chunk = d[i:i + block]
        e = entropy(chunk)
        v, _ = off_to_vaddr(secs, i)
        bar = "#" * int(e * 8)
        print(f"{i:#10x} {(v if v else 0):#12x} {e:5.2f} {printable_ratio(chunk):7.2f}  {bar}")


def cmd_payloads(path, block=4096, thresh=7.6, minlen=32768):
    d = load(path)
    runs, cur = [], None
    for i in range(0, len(d), block):
        e = entropy(d[i:i + block])
        if e >= thresh:
            cur = [i, i + block] if cur is None else [cur[0], i + block]
        else:
            if cur and cur[1] - cur[0] >= minlen:
                runs.append(tuple(cur))
            cur = None
    if cur and cur[1] - cur[0] >= minlen:
        runs.append(tuple(cur))
    if not runs:
        print("未发现高熵长区间")
    for a, b in runs:
        print(f"[载荷候选] offset {a:#x} - {b:#x}  ({b-a:,} 字节, 熵≈{entropy(d[a:b]):.2f})")


def cmd_initarray(path):
    d = load(path)
    secs = sections(path)
    ia = next((s for s in secs if s["name"] == ".init_array"), None)
    if not ia:
        print("没有 .init_array")
        return
    # 解析 .rela.dyn，找落在这个区间的 RELATIVE 重定位
    rela = next((s for s in secs if s["name"] == ".rela.dyn"), None)
    slots = {}
    if rela:
        n = rela["size"] // 24
        for i in range(n):
            off, info, add = struct.unpack_from("<QQq", d, rela["off"] + 24 * i)
            typ = info & 0xffffffff
            if typ == 1027 and ia["addr"] <= off < ia["addr"] + ia["size"]:
                slots[off] = add
    print(f".init_array @ {ia['addr']:#x}  size={ia['size']}")
    for i in range(ia["size"] // 8):
        slot = ia["addr"] + 8 * i
        raw = struct.unpack_from("<Q", d, ia["off"] + 8 * i)[0]
        tgt = slots.get(slot, raw)
        if tgt:
            print(f"  [{i}] slot {slot:#x} -> {tgt:#x}")


def _printable(s):
    return "".join(chr(c) if 32 <= c < 127 else "." for c in s)


def cmd_find(path, needle):
    d = load(path)
    secs = sections(path)
    nb = needle.encode("utf-8", "ignore")
    hits = 0
    start = 0
    while True:
        i = d.find(nb, start)
        if i < 0:
            break
        v, sec = off_to_vaddr(secs, i)
        print(f"hit offset={i:#x} vaddr={(v if v else 0):#x} sec={sec or '?'}")
        print(f"  ctx: {_printable(d[max(0,i-40):i+len(nb)+40])}")
        hits += 1
        start = i + 1
        if hits >= 40:
            print("...(截断)")
            break
    if not hits:
        print(f"未找到 {needle!r}（可能被加密或宽字符存放）")


def cmd_wide(path):
    d = load(path)
    pats = [
        ("UTF-16LE", re.compile(rb"(?:[\x00-\xff][\x00-\xff][\x00\x4e-\x9f]){4,}"), "utf-16le"),
        ("UTF-32LE", re.compile(rb"(?:[\x00-\xff][\x00-\xff][\x00\x4e-\x9f]\x00){2,}"), "utf-32le"),
    ]
    for name, pat, enc in pats:
        found = 0
        print(f"--- {name} ---")
        for m in pat.finditer(d):
            try:
                s = m.group().decode(enc, "ignore").strip("\x00")
            except Exception:
                continue
            if len(s) >= 2 and any("\u4e00" <= ch <= "\u9fff" for ch in s):
                print(f"{m.start():#x} {s!r}")
                found += 1
                if found >= 30:
                    break
        if not found:
            print("(无)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path")
    ap.add_argument("--entropy", action="store_true")
    ap.add_argument("--payloads", action="store_true")
    ap.add_argument("--initarray", action="store_true")
    ap.add_argument("--find")
    ap.add_argument("--wide", action="store_true")
    a = ap.parse_args()
    if a.entropy:
        cmd_entropy(a.path)
    elif a.payloads:
        cmd_payloads(a.path)
    elif a.initarray:
        cmd_initarray(a.path)
    elif a.find:
        cmd_find(a.path, a.find)
    elif a.wide:
        cmd_wide(a.path)
    else:
        cmd_overview(a.path)


if __name__ == "__main__":
    main()
