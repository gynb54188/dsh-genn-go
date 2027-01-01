#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
triage.py —— 十秒出一份目标的结构摘要（PE / ELF / APK / DEX）

作者：@assbl777   频道：@aits666

只用标准库，不依赖 pefile / pyelftools。

用法：
    python3 triage.py target.exe
    python3 triage.py app.apk --json
    python3 triage.py target --strings 6 --max-strings 200

输出：格式 / 架构 / 入口 / 节区与熵 / 导入 / 壳与语言指纹 / 关键字符串。
"""

import argparse
import hashlib
import json
import math
import os
import re
import struct
import sys
import zipfile
from collections import Counter

# ---------------------------------------------------------------- 基础工具

PRINTABLE = re.compile(rb"[\x20-\x7e]{4,}")


def read(path, off, size):
    with open(path, "rb") as f:
        f.seek(off)
        return f.read(size)


def entropy(data):
    if not data:
        return 0.0
    c = Counter(data)
    n = len(data)
    return -sum((v / n) * math.log2(v / n) for v in c.values())


def hashes(path):
    h = {k: hashlib.new(k) for k in ("md5", "sha1", "sha256")}
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            for v in h.values():
                v.update(chunk)
    return {k: v.hexdigest() for k, v in h.items()}


def detect_magic(path):
    head = read(path, 0, 0x400)
    if head[:2] == b"MZ":
        return "pe"
    if head[:4] == b"\x7fELF":
        return "elf"
    if head[:4] == b"dex\n":
        return "dex"
    if head[:4] in (b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf",
                    b"\xce\xfa\xed\xfe", b"\xcf\xfa\xed\xfe"):
        return "macho"
    if head[:4] == b"PK\x03\x04":
        return "zip"
    if head[:5] == b"\xfd7zXZ":
        return "xz"
    if head[:2] == b"\x1f\x8b":
        return "gzip"
    if head[:4] == b"hsqs":
        return "squashfs"
    return "unknown"


def ascii_strings(data, minlen=4, limit=None):
    out = [m.group().decode("latin-1") for m in PRINTABLE.finditer(data) if len(m.group()) >= minlen]
    return out[:limit] if limit else out


def utf16_strings(data, minlen=4, limit=None):
    out = []
    for m in re.finditer(rb"(?:[\x20-\x7e]\x00){4,}", data):
        try:
            s = m.group().decode("utf-16le")
        except UnicodeDecodeError:
            continue
        if len(s) >= minlen:
            out.append(s)
        if limit and len(out) >= limit:
            break
    return out


# ---------------------------------------------------------------- PE

PE_MACHINES = {
    0x014c: "x86", 0x8664: "x86_64", 0x01c0: "ARM", 0x01c4: "ARMv7",
    0xaa64: "ARM64", 0x0200: "IA64", 0x01c2: "Thumb",
}

PACKER_SECTIONS = {
    "UPX0": "UPX", "UPX1": "UPX", ".aspack": "ASPack", ".adata": "ASPack",
    ".petite": "Petite", ".themida": "Themida", ".vmp0": "VMProtect",
    ".vmp1": "VMProtect", ".enigma1": "Enigma", ".enigma2": "Enigma",
    ".mpress1": "MPRESS", ".mpress2": "MPRESS", "PEC2": "PECompact",
    ".boom": "Themida", ".packed": "unknown-packer",
}

INTERESTING_APIS = [
    "InternetOpen", "HttpSendRequest", "WinHttp", "URLDownloadToFile",
    "CreateProcess", "ShellExecute", "WinExec", "LoadLibrary", "GetProcAddress",
    "VirtualAlloc", "VirtualProtect", "WriteProcessMemory", "CreateRemoteThread",
    "RegSetValue", "RegQueryValue", "CryptEncrypt", "CryptDecrypt",
    "IsDebuggerPresent", "CheckRemoteDebuggerPresent", "NtQueryInformationProcess",
    "GetTickCount", "QueryPerformanceCounter", "Sleep",
]


def parse_pe(path):
    info = {}
    data = read(path, 0, 0x1000)
    if len(data) < 0x40:
        return info
    e_lfanew = struct.unpack_from("<I", data, 0x3C)[0]
    head = read(path, e_lfanew, 0x400)
    if head[:4] != b"PE\x00\x00":
        info["error"] = "PE 签名缺失"
        return info

    machine, nsec, timestamp, _, _, optsize, chars = struct.unpack_from("<HHIIIHH", head, 4)
    info["machine"] = PE_MACHINES.get(machine, hex(machine))
    info["sections_count"] = nsec
    info["compile_time"] = timestamp
    info["characteristics"] = hex(chars)

    opt = head[24:24 + optsize]
    if len(opt) >= 2:
        magic = struct.unpack_from("<H", opt, 0)[0]
        info["pe_type"] = "PE32+" if magic == 0x20B else "PE32"
        ep = struct.unpack_from("<I", opt, 16)[0]
        info["entry_rva"] = hex(ep)
        if magic == 0x20B:
            info["image_base"] = hex(struct.unpack_from("<Q", opt, 24)[0])
            ndd_off = 108
        else:
            info["image_base"] = hex(struct.unpack_from("<I", opt, 28)[0])
            ndd_off = 92
        try:
            ndd = struct.unpack_from("<I", opt, ndd_off)[0]
        except struct.error:
            ndd = 0
        info["data_dirs"] = []
        for i in range(min(ndd, 16)):
            try:
                rva, size = struct.unpack_from("<II", opt, ndd_off + 4 + i * 8)
            except struct.error:
                break
            if rva and size:
                info["data_dirs"].append({"index": i, "rva": hex(rva), "size": size})

    sec_off = 24 + optsize
    sections = []
    for i in range(nsec):
        s = head[sec_off + i * 40: sec_off + (i + 1) * 40]
        if len(s) < 40:
            break
        name = s[:8].rstrip(b"\x00").decode("latin-1", "replace")
        vsize, vaddr, rawsize, rawptr = struct.unpack_from("<IIII", s, 8)
        sflags = struct.unpack_from("<I", s, 36)[0]
        raw = read(path, rawptr, min(rawsize, 4 << 20))
        sections.append({
            "name": name, "vaddr": hex(vaddr), "vsize": vsize,
            "rawptr": hex(rawptr), "rawsize": rawsize,
            "entropy": round(entropy(raw), 2),
            "flags": hex(sflags),
        })
    info["sections"] = sections
    info["packer_section_hits"] = [PACKER_SECTIONS[s["name"]] for s in sections if s["name"] in PACKER_SECTIONS]
    info["high_entropy_sections"] = [s["name"] for s in sections if s["entropy"] > 7.0 and s["rawsize"] > 4096]
    return info


def pe_imports(path):
    try:
        data = open(path, "rb").read()
    except OSError:
        return {}
    if data[:2] != b"MZ":
        return {}
    try:
        e_lfanew = struct.unpack_from("<I", data, 0x3C)[0]
        nsec = struct.unpack_from("<H", data, e_lfanew + 6)[0]
        optsize = struct.unpack_from("<H", data, e_lfanew + 20)[0]
        opt_off = e_lfanew + 24
        magic = struct.unpack_from("<H", data, opt_off)[0]
    except struct.error:
        return {}
    ndd_off = opt_off + (108 if magic == 0x20B else 92)
    try:
        imp_rva, imp_size = struct.unpack_from("<II", data, ndd_off + 8)
    except struct.error:
        return {}
    sec_off = opt_off + optsize
    sections = []
    for i in range(nsec):
        s = data[sec_off + i * 40: sec_off + (i + 1) * 40]
        if len(s) < 40:
            break
        vsize, vaddr, rawsize, rawptr = struct.unpack_from("<IIII", s, 8)
        sections.append((vaddr, vsize, rawptr, rawsize))

    def rva2off(rva):
        for vaddr, vsize, rawptr, rawsize in sections:
            if vaddr <= rva < vaddr + max(vsize, rawsize):
                return rawptr + (rva - vaddr)
        return None

    if not imp_rva:
        return {}
    off = rva2off(imp_rva)
    if off is None:
        return {}
    imports = {}
    is64 = magic == 0x20B
    for i in range(64):
        base = off + i * 20
        if base + 20 > len(data):
            break
        try:
            oft, ts, fc, name_rva, ft = struct.unpack_from("<IIIII", data, base)
        except struct.error:
            break
        if name_rva == 0:
            break
        no = rva2off(name_rva)
        if no is None:
            continue
        end = data.find(b"\x00", no)
        dll = data[no:end].decode("latin-1", "replace")
        funcs = []
        thunk = rva2off(oft or ft)
        if thunk:
            step = 8 if is64 else 4
            for j in range(512):
                pos = thunk + j * step
                if pos + step > len(data):
                    break
                v = struct.unpack_from("<Q" if is64 else "<I", data, pos)[0]
                if v == 0:
                    break
                if v & (1 << (63 if is64 else 31)):
                    funcs.append("ord:%d" % (v & 0xFFFF))
                else:
                    fo = rva2off(v & 0x7FFFFFFF)
                    if fo is None:
                        continue
                    e = data.find(b"\x00", fo + 2)
                    funcs.append(data[fo + 2:e].decode("latin-1", "replace"))
        imports[dll] = funcs
    return imports


# ---------------------------------------------------------------- ELF

ELF_MACHINES = {3: "x86", 62: "x86_64", 40: "ARM", 183: "ARM64", 8: "MIPS", 243: "RISC-V"}


def parse_elf(path):
    data = open(path, "rb").read()
    info = {}
    if data[:4] != b"\x7fELF":
        return info
    is64 = data[4] == 2
    endian = "<" if data[5] == 1 else ">"
    info["class"] = "ELF64" if is64 else "ELF32"
    info["endian"] = "little" if endian == "<" else "big"
    e_type, e_machine = struct.unpack_from(endian + "HH", data, 16)
    info["type"] = {1: "REL", 2: "EXEC", 3: "DYN(PIE/so)", 4: "CORE"}.get(e_type, str(e_type))
    info["machine"] = ELF_MACHINES.get(e_machine, hex(e_machine))

    if is64:
        e_entry, e_phoff, e_shoff = struct.unpack_from(endian + "QQQ", data, 24)
        e_phentsize, e_phnum, e_shentsize, e_shnum, e_shstrndx = struct.unpack_from(endian + "HHHHH", data, 54)
    else:
        e_entry, e_phoff, e_shoff = struct.unpack_from(endian + "III", data, 24)
        e_phentsize, e_phnum, e_shentsize, e_shnum, e_shstrndx = struct.unpack_from(endian + "HHHHH", data, 42)
    info["entry"] = hex(e_entry)

    sections = []
    if e_shoff and e_shnum and e_shoff + e_shnum * e_shentsize <= len(data):
        o = e_shoff + e_shstrndx * e_shentsize
        if is64:
            _, _, shstr_off, shstr_size = struct.unpack_from(endian + "IIQQ", data, o)
        else:
            _, _, shstr_off, shstr_size = struct.unpack_from(endian + "IIII", data, o)
        names = data[shstr_off:shstr_off + shstr_size]
        for i in range(e_shnum):
            o = e_shoff + i * e_shentsize
            if is64:
                name_off, sh_type, flags, addr, off, size = struct.unpack_from(endian + "IIQQQQ", data, o)
            else:
                name_off, sh_type, flags, addr, off, size = struct.unpack_from(endian + "IIIIII", data, o)
            nul = names.find(b"\x00", name_off)
            name = names[name_off:nul].decode("latin-1", "replace") if name_off < len(names) else ""
            if not name:
                continue
            ent = round(entropy(data[off:off + min(size, 4 << 20)]), 2) if sh_type != 8 else 0
            sections.append({"name": name, "addr": hex(addr), "size": size, "entropy": ent})
    info["sections"] = sections

    info["needed"] = sorted(set(m.group().decode() for m in re.finditer(rb"lib[\w\.\-+]+\.so(?:\.\d+)*", data)))[:40]
    interp = re.search(rb"/lib(?:64)?/ld-[\w\.\-]+\.so\.\d", data)
    if interp:
        info["interpreter"] = interp.group().decode()
    return info


# ---------------------------------------------------------------- APK / DEX

APK_PACKER_DIRS = {
    "libjiagu": "360加固", "libshella": "梆梆", "libsecexe": "梆梆", "libsecmain": "梆梆",
    "libDexHelper": "顶象", "libmobisec": "阿里聚安全", "aliprotect": "阿里聚安全",
    "libtup": "腾讯乐固", "libshell": "腾讯乐固", "libtosprotection": "腾讯乐固",
    "libnesec": "网易易盾", "libnqshield": "网秦", "libbaiduprotect": "百度加固",
    "libexec.so": "爱加密", "libexecmain": "爱加密",
}

KEY_FILES = {
    "libapp.so": "Flutter (libapp.so)",
    "libflutter.so": "Flutter",
    "libil2cpp.so": "Unity il2cpp",
    "global-metadata.dat": "Unity il2cpp metadata",
    "libunity.so": "Unity",
    "libmono.so": "Unity Mono",
    "libhermes.so": "React Native (Hermes)",
    "libreactnativejni.so": "React Native",
    "index.android.bundle": "React Native bundle",
    "app.asar": "Electron (asar)",
    "main.jsbundle": "React Native (iOS bundle)",
}


def parse_zip(path):
    info = {"entries": 0, "dex": [], "libs": {}, "assets": 0, "interesting": []}
    try:
        zf = zipfile.ZipFile(path)
    except zipfile.BadZipFile:
        info["error"] = "不是有效 zip"
        return info
    names = zf.namelist()
    info["entries"] = len(names)
    info["dex"] = [n for n in names if re.match(r"^classes\d*\.dex$", n)]
    for n in names:
        if n.startswith("lib/"):
            part = n.split("/")
            if len(part) >= 3:
                info["libs"].setdefault(part[1], []).append(os.path.basename(n))
        elif n.startswith("assets/"):
            info["assets"] += 1
        base = os.path.basename(n)
        for key, label in KEY_FILES.items():
            if base == key and label not in info["interesting"]:
                info["interesting"].append(label)
    info["packers"] = sorted({v for k, v in APK_PACKER_DIRS.items()
                              if any(os.path.basename(n).startswith(k) for n in names)})
    info["manifest"] = "AndroidManifest.xml" in names
    return info


def parse_dex(path):
    data = read(path, 0, 0x70)
    if len(data) < 0x70:
        return {}
    try:
        string_ids, type_ids, proto_ids, field_ids, method_ids, class_defs = struct.unpack_from("<IIIIII", data, 0x38)
    except struct.error:
        return {}
    return {
        "version": data[4:8].decode("latin-1", "replace").strip("\x00"),
        "strings": string_ids, "types": type_ids, "protos": proto_ids,
        "fields": field_ids, "methods": method_ids, "classes": class_defs,
    }


# ---------------------------------------------------------------- 指纹

def fingerprint(kind, pe_info=None, elf_info=None, zip_info=None, s=""):
    hits = []
    if kind == "pe":
        dlls = " ".join((pe_info.get("imports") or {}).keys()).lower()
        if "mscoree.dll" in dlls:
            hits.append(".NET (mscoree.dll)")
        if pe_info.get("packer_section_hits"):
            hits.extend(pe_info["packer_section_hits"])
        if "PYZ-00.pyz" in s or "_MEIPASS" in s or "python3" in s:
            hits.append("Python (PyInstaller)")
        if "app.asar" in s or "electron" in s.lower():
            hits.append("Electron")
        if "Go build ID" in s or "runtime.main" in s or "go1." in s:
            hits.append("Go")
        if "rust_panic" in s or "core::panicking" in s:
            hits.append("Rust")
        if "libcef" in dlls:
            hits.append("CEF/Chromium")
    if kind == "elf":
        needed = " ".join(elf_info.get("needed", [])).lower()
        for k, label in (("libflutter", "Flutter"), ("libil2cpp", "Unity il2cpp"),
                         ("libmono", "Unity Mono"), ("libpython", "Python native"),
                         ("libreactnative", "React Native")):
            if k in needed or k in s.lower():
                hits.append(label)
        if "libmonochrome" in needed or "libwebviewchromium" in needed:
            hits.append("Chromium/WebView")
    if kind == "zip" and zip_info:
        hits.extend(zip_info.get("interesting", []))
        hits.extend(zip_info.get("packers", []))
    return sorted(set(hits))


# ---------------------------------------------------------------- 主流程

def triage(path, minlen=4, max_strings=200):
    if not os.path.isfile(path):
        return {"error": "文件不存在: %s" % path}
    size = os.path.getsize(path)
    kind = detect_magic(path)
    report = {
        "file": os.path.abspath(path),
        "size": size,
        "size_human": "%.2f MB" % (size / 1048576) if size >= 1048576 else "%d KB" % max(1, size // 1024),
        "hashes": hashes(path),
        "kind": kind,
    }

    pe_info = {}
    if kind == "pe":
        pe_info = parse_pe(path)
        pe_info["imports"] = pe_imports(path)
        report["pe"] = pe_info
    elif kind == "elf":
        report["elf"] = parse_elf(path)
    elif kind == "zip":
        report["zip"] = parse_zip(path)
        try:
            zf = zipfile.ZipFile(path)
            blob = zf.read("AndroidManifest.xml")[:8192]
            if blob[:2] == b"\x03\x00":
                report["zip"]["manifest_binary_xml"] = True
                m = re.search(rb"([a-z][a-z0-9_]*(?:\.[a-z0-9_]+){2,})", blob, re.I)
                if m:
                    report["zip"]["package_guess"] = m.group(1).decode("latin-1", "replace")
        except Exception:
            pass
    elif kind == "dex":
        report["dex"] = parse_dex(path)

    sample = read(path, 0, min(size, 16 << 20))
    if kind == "zip":
        try:
            zf = zipfile.ZipFile(path)
            cand = [n for n in zf.namelist() if n.endswith(".dex")][:2]
            joined = b"".join(zf.read(n)[:4 << 20] for n in cand)
            if joined:
                sample = joined
        except Exception:
            pass
    strs = ascii_strings(sample, minlen, max_strings)
    ustrs = utf16_strings(sample, minlen, 50)
    report["strings_sample"] = strs
    report["strings_sample_utf16"] = ustrs

    text = "\n".join(strs) + "\n" + "\n".join(ustrs)
    report["fingerprint"] = fingerprint(kind, pe_info, report.get("elf", {}), report.get("zip", {}), text)

    verdict = []
    if kind == "pe" and (pe_info.get("packer_section_hits") or pe_info.get("high_entropy_sections")):
        verdict.append("疑似加壳（壳节名或高熵节区）")
    if kind == "zip" and report.get("zip", {}).get("packers"):
        verdict.append("疑似加固：" + "、".join(report["zip"]["packers"]))
    report["verdict"] = verdict
    return report


def render(r):
    if "error" in r:
        return "错误: " + r["error"]
    L = ["文件      %s" % r["file"],
         "大小      %s" % r["size_human"],
         "sha256    %s" % r["hashes"]["sha256"],
         "格式      %s" % r["kind"]]
    if r.get("fingerprint"):
        L.append("指纹      %s" % "、".join(r["fingerprint"]))
    if r.get("verdict"):
        L.append("判定      %s" % "；".join(r["verdict"]))

    pe = r.get("pe")
    if pe:
        L.append("")
        L.append("[PE] %s %s  入口 %s  ImageBase %s  时间戳 %s" % (
            pe.get("pe_type", "?"), pe.get("machine", "?"),
            pe.get("entry_rva", "?"), pe.get("image_base", "?"), pe.get("compile_time", "?")))
        L.append("  节区:")
        for s in pe.get("sections", []):
            L.append("    %-10s va=%-10s raw=%-10s size=%-9d H=%.2f" % (
                s["name"], s["vaddr"], s["rawptr"], s["rawsize"], s["entropy"]))
        imports = pe.get("imports") or {}
        if imports:
            L.append("  导入 (%d DLL):" % len(imports))
            flat = []
            for dll, funcs in imports.items():
                flat.extend(funcs)
                L.append("    %-22s %d 个: %s" % (dll, len(funcs), ", ".join(funcs[:8]) + ("..." if len(funcs) > 8 else "")))
            hot = [a for a in INTERESTING_APIS if any(a in f for f in flat)]
            if hot:
                L.append("  敏感 API: %s" % ", ".join(hot))
        else:
            L.append("  导入: 空或不可解析（加壳典型特征）")

    elf = r.get("elf")
    if elf:
        L.append("")
        L.append("[ELF] %s %s %s  入口 %s" % (elf.get("class"), elf.get("machine"), elf.get("type"), elf.get("entry")))
        if elf.get("interpreter"):
            L.append("  interpreter %s" % elf["interpreter"])
        if elf.get("needed"):
            L.append("  依赖: %s" % ", ".join(elf["needed"][:15]))
        for s in [x for x in elf.get("sections", []) if x["size"] > 100000][:10]:
            L.append("    %-14s addr=%-12s size=%-9d H=%.2f" % (s["name"], s["addr"], s["size"], s["entropy"]))

    z = r.get("zip")
    if z:
        L.append("")
        L.append("[ZIP/APK] 条目 %d  dex %d  assets %d  Manifest %s%s" % (
            z.get("entries", 0), len(z.get("dex", [])), z.get("assets", 0),
            "有" if z.get("manifest") else "无",
            ("  包名猜测 " + z["package_guess"]) if z.get("package_guess") else ""))
        if z.get("libs"):
            L.append("  ABI: %s" % ", ".join(sorted(z["libs"].keys())))
            for abi in sorted(z["libs"].keys()):
                L.append("    %-8s %s" % (abi, ", ".join(z["libs"][abi][:12])))
        if z.get("interesting"):
            L.append("  关键文件: %s" % ", ".join(z["interesting"]))
        if z.get("packers"):
            L.append("  加固指纹: %s" % "、".join(z["packers"]))

    dex = r.get("dex")
    if dex:
        L.append("")
        L.append("[DEX] 版本 %s  类 %d  方法 %d  字符串 %d" % (
            dex.get("version"), dex.get("classes", 0), dex.get("methods", 0), dex.get("strings", 0)))

    if r.get("strings_sample"):
        L.append("")
        L.append("[字符串采样 %d 条]" % len(r["strings_sample"]))
        for s in r["strings_sample"][:40]:
            L.append("  " + s[:120])
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser(description="PE/ELF/APK/DEX 十秒分诊  |  @assbl777 / @aits666")
    ap.add_argument("target", help="目标文件")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument("--strings", type=int, default=4, help="字符串最小长度 (默认 4)")
    ap.add_argument("--max-strings", type=int, default=200, help="字符串采样上限 (默认 200)")
    ap.add_argument("--out", help="结果写到文件")
    a = ap.parse_args()

    r = triage(a.target, a.strings, a.max_strings)
    text = json.dumps(r, ensure_ascii=False, indent=2) if a.json else render(r)
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(text)
        print("已写入 %s" % a.out)
    else:
        print(text)
    return 0 if "error" not in r else 2


if __name__ == "__main__":
    sys.exit(main())
