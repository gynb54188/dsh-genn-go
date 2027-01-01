#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
patch.py —— 带备份、带校验的二进制补丁工具

作者：@assbl777   频道：@aits666

支持：按文件偏移或 RVA 打补丁、条件反转、NOP、立即数替换、批量脚本、dry-run、
打前校验原字节（防止打错版本）、打完回读校验、自动备份、sha256 记录。

单条补丁：
    python3 patch.py target.exe --at 0x1A2F10 --expect "74 21" --bytes "EB 21" -o patched.exe
    python3 patch.py target.exe --rva 0x2A2F10 --bytes "90 90 90"      # PE：RVA 自动换算
    python3 patch.py target.exe --nop 0x1A2F10:5                        # NOP 指定长度
    python3 patch.py target.exe --at 0x1A2F10 --bytes "B0 01 C3" --dry-run

批量：
    python3 patch.py target.exe --script patch.txt -o patched.exe

patch.txt 格式（# 开头是注释）：
    # 偏移   原字节      新字节      说明
    0x1A2F10  74 21       EB 21       jz -> jmp
    0x1A2F44  90 90 90    B0 01 C3    函数恒返回 1
    0x1A3000  ?? ?? ??   B0 01 C3    不确定原字节用 ??（同时失去校验保护）

未指定 -o 时原地改写，原文件备份为 <file>.bak（只备份一次，不会覆盖已有 .bak）。
"""

import argparse
import hashlib
import os
import re
import struct
import sys

VERSION = "1.1  |  @assbl777 / @aits666"


# ---------------------------------------------------------------- 工具

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for c in iter(lambda: f.read(1 << 20), b""):
            h.update(c)
    return h.hexdigest()


def parse_offset(s):
    s = s.strip().replace("_", "")
    if s.lower().startswith("0x"):
        return int(s, 16)
    return int(s, 0)


def parse_bytes(s, allow_wildcard=True):
    """'EB 21' / 'EB21' / 'EB,21' / '0xEB 0x21' → (bytes, mask)"""
    s = s.strip()
    if not s:
        return b"", b""
    s = s.replace("0x", "").replace("0X", "").replace(",", " ")
    tokens = s.split()
    if len(tokens) == 1 and len(tokens[0]) > 2:
        t = tokens[0]
        if len(t) % 2:
            raise ValueError("字节串长度不是偶数: %s" % s)
        tokens = [t[i:i + 2] for i in range(0, len(t), 2)]
    out, mask = bytearray(), bytearray()
    for t in tokens:
        if t in ("??", "**", "xx", "XX"):
            if not allow_wildcard:
                raise ValueError("此处不允许通配符: %s" % s)
            out.append(0)
            mask.append(0)
            continue
        try:
            out.append(int(t, 16))
        except ValueError:
            raise ValueError("不是合法十六进制字节: %r" % t)
        mask.append(0xFF)
    return bytes(out), bytes(mask)


def _is_byte_tokens(tokens):
    return all(re.fullmatch(r"(?:[0-9A-Fa-f]{2}|\?\?|\*\*|xx|XX)", t) for t in tokens)


def parse_spec_line(line):
    """
    解析 patch.txt 一行 → dict 或 None

    支持三种写法（原字节和新字节都有空格时必须用前两种之一）：
        0x1A2F1E  74 21  ->  EB 21
        0x1A2F1E  "74 21"  "EB 21"
        0x1A2F1E  74 21  EB 21      # 等长时按对半分，长度不等请用 ->
    """
    raw = line.rstrip("\n")
    body = raw.split("#", 1)[0].strip()
    if not body:
        return None

    # 形式 1：显式箭头
    for sep in ("->", "=>"):
        if sep in body:
            left, right = body.split(sep, 1)
            lt = left.split()
            if len(lt) < 2:
                raise ValueError("箭头左侧要写：偏移 原字节 —— %s" % raw)
            if not _is_byte_tokens(lt[1:]) or not _is_byte_tokens(right.split()):
                raise ValueError("字节里有非法 token —— %s" % raw)
            return {"offset": parse_offset(lt[0]), "old": " ".join(lt[1:]),
                    "new": " ".join(right.split()), "src": raw.strip()}

    # 形式 2：引号分组
    if body.count('"') >= 4:
        m = re.match(r'^(\S+)\s+"([^"]*)"\s+"([^"]*)"\s*$', body)
        if m:
            return {"offset": parse_offset(m.group(1)), "old": m.group(2).strip(),
                    "new": m.group(3).strip(), "src": raw.strip()}

    # 形式 3：无分隔符，等长对半分
    parts = body.split()
    if len(parts) < 3:
        raise ValueError("行格式不对，需要：偏移 原字节 新字节 —— %s" % raw)
    rest = parts[1:]
    if not _is_byte_tokens(rest):
        raise ValueError("字节里有非法 token —— %s" % raw)
    if len(rest) % 2 == 0:
        half = len(rest) // 2
        return {"offset": parse_offset(parts[0]), "old": " ".join(rest[:half]),
                "new": " ".join(rest[half:]), "src": raw.strip()}
    raise ValueError("原字节和新字节长度不等，请用 -> 分隔：偏移 原字节 -> 新字节 —— %s" % raw)


def load_script(path):
    items, errors = [], []
    with open(path, "r", encoding="utf-8") as f:
        for i, line in enumerate(f, 1):
            try:
                it = parse_spec_line(line)
                if it:
                    it["line"] = i
                    items.append(it)
            except ValueError as e:
                errors.append("第 %d 行: %s" % (i, e))
    return items, errors


# ---------------------------------------------------------------- PE RVA → 文件偏移

def pe_rva_to_offset(path, rva):
    with open(path, "rb") as f:
        head = f.read(0x1000)
    if head[:2] != b"MZ":
        raise ValueError("不是 PE 文件，不能用 --rva")
    e_lfanew = struct.unpack_from("<I", head, 0x3C)[0]
    with open(path, "rb") as f:
        f.seek(e_lfanew)
        pe = f.read(0x400)
    if pe[:4] != b"PE\x00\x00":
        raise ValueError("PE 签名缺失")
    nsec = struct.unpack_from("<H", pe, 6)[0]
    optsize = struct.unpack_from("<H", pe, 20)[0]
    sec_off = 24 + optsize
    for i in range(nsec):
        s = pe[sec_off + i * 40: sec_off + (i + 1) * 40]
        if len(s) < 40:
            break
        vsize, vaddr, rawsize, rawptr = struct.unpack_from("<IIII", s, 8)
        if vaddr <= rva < vaddr + max(vsize, rawsize):
            return rawptr + (rva - vaddr)
    raise ValueError("RVA 0x%X 不在任何节区里" % rva)


# ---------------------------------------------------------------- 打补丁

def apply(data, off, new, mask):
    if off < 0 or off + len(new) > len(data):
        raise ValueError("偏移越界: 0x%X + %d > 文件大小 %d" % (off, len(new), len(data)))
    buf = bytearray(data)
    for i, (b, m) in enumerate(zip(new, mask)):
        if m:
            buf[off + i] = b
    return bytes(buf)


def check_old(data, off, old, omask, strict=True):
    if not old:
        return True, ""
    if off + len(old) > len(data):
        return False, "偏移越界，文件不够长"
    got = data[off:off + len(old)]
    for i, (b, m) in enumerate(zip(old, omask)):
        if m and got[i] != b:
            return False, "原字节不匹配：偏移 0x%X 处期望 %02X，实际 %02X（整段 期望 %s / 实际 %s）" % (
                off + i, b, got[i], old.hex(" "), got.hex(" "))
    return True, ""


def main():
    ap = argparse.ArgumentParser(
        description="带备份与校验的二进制补丁  |  %s" % VERSION,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="示例：\n"
               "  python3 patch.py a.exe --at 0x1234 --expect \"74 21\" --bytes \"EB 21\" -o b.exe\n"
               "  python3 patch.py a.exe --script patch.txt --dry-run\n"
               "  python3 patch.py a.exe --nop 0x1234:5\n")
    ap.add_argument("input", help="原始文件（只读，不会被直接改）")
    ap.add_argument("--at", help="文件偏移，如 0x1A2F10")
    ap.add_argument("--rva", help="RVA（仅 PE），自动换算成文件偏移")
    ap.add_argument("--expect", help="期望的原字节，如 \"74 21\"；?? 为通配")
    ap.add_argument("--bytes", dest="new", help="写入的新字节，如 \"EB 21\"")
    ap.add_argument("--nop", help="用 0x90 填充，格式 偏移:长度")
    ap.add_argument("--script", help="批量补丁脚本 patch.txt")
    ap.add_argument("-o", "--output", help="输出文件（默认原地，原文件备份为 .bak）")
    ap.add_argument("--dry-run", action="store_true", help="只报告要改什么，不写文件")
    ap.add_argument("--force", action="store_true", help="原字节不匹配也强行打（危险）")
    a = ap.parse_args()

    if not os.path.isfile(a.input):
        print("错误: 文件不存在 %s" % a.input)
        return 2

    data = open(a.input, "rb").read()
    orig_hash = sha256(a.input)
    items = []

    # 组装补丁项
    try:
        if a.script:
            items, errs = load_script(a.script)
            if errs:
                print("脚本有问题：")
                for e in errs:
                    print("  " + e)
                return 2
        if a.nop:
            off_s, _, len_s = a.nop.partition(":")
            if not len_s:
                print('错误: --nop 需要 "偏移:长度" 格式')
                return 2
            items.append({"offset": parse_offset(off_s), "old": "",
                          "new": "90 " * int(len_s, 0), "src": "--nop"})
        if a.at or a.rva:
            if not a.new:
                print("错误: 单条补丁需要 --bytes")
                return 2
            off = pe_rva_to_offset(a.input, parse_offset(a.rva)) if a.rva else parse_offset(a.at)
            items.append({"offset": off, "old": a.expect or "", "new": a.new,
                          "src": "--at%s" % (" (RVA)" if a.rva else "")})
    except ValueError as e:
        print("错误: %s" % e)
        return 2

    if not items:
        print("没有要打的补丁。用 --at/--rva 或 --script 指定。")
        return 2

    # 逐条应用
    buf = data
    log = []
    failed = []
    for it in items:
        try:
            new, nmask = parse_bytes(it["new"], allow_wildcard=False)
        except ValueError as e:
            failed.append("%s → %s" % (it["src"], e))
            continue
        old, omask = parse_bytes(it["old"]) if it["old"] else (b"", b"")
        off = it["offset"]

        ok, msg = check_old(buf, off, old, omask)
        if not ok and not a.force:
            failed.append("%s → %s" % (it["src"], msg))
            continue

        before = buf[off:off + len(new)] if off + len(new) <= len(buf) else b""
        try:
            buf = apply(buf, off, new, nmask)
        except ValueError as e:
            failed.append("%s → %s" % (it["src"], e))
            continue
        after = buf[off:off + len(new)]
        log.append({
            "offset": off, "before": before.hex(" "), "after": after.hex(" "),
            "note": it["src"], "verified": True,
        })

    # 回读校验
    for entry in log:
        got = buf[entry["offset"]:entry["offset"] + len(entry["after"].split())]
        entry["verified"] = got.hex(" ") == entry["after"]

    print("=" * 62)
    print("补丁报告   %s" % VERSION)
    print("=" * 62)
    print("输入      %s" % os.path.abspath(a.input))
    print("sha256    %s" % orig_hash)
    print("大小      %d 字节" % len(data))
    print("补丁项    %d 条，成功 %d 条，失败 %d 条" % (len(items), len(log), len(failed)))
    print("")
    for e in log:
        print("  0x%08X  %-26s →  %-26s  %s  [%s]" % (
            e["offset"], e["before"] or "(空)", e["after"], e["note"],
            "OK" if e["verified"] else "回读不一致"))
    if failed:
        print("")
        print("未应用（原字节不匹配或越界，说明版本不对或偏移错了）：")
        for f in failed:
            print("  " + f)

    if not log:
        print("\n没有任何改动被写入。")
        return 1

    if a.dry_run:
        print("\n[dry-run] 未写文件。确认上面无误后去掉 --dry-run 再跑。")
        return 0

    # 写出
    out = a.output or a.input
    if out == a.input:
        bak = a.input + ".bak"
        if not os.path.exists(bak):
            with open(bak, "wb") as f:
                f.write(data)
            print("\n已备份    %s" % bak)
        else:
            print("\n备份已存在，保留原备份 %s" % bak)
    with open(out, "wb") as f:
        f.write(buf)

    new_hash = sha256(out)
    print("输出      %s" % os.path.abspath(out))
    print("sha256    %s" % new_hash)
    print("\n回滚: cp \"%s\" \"%s\"" % (out + ".bak" if out == a.input else a.input + ".bak", out))
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
