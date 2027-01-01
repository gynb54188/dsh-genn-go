#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
keygen_lab.py —— 注册码算法实验室：从「几组名字→注册码」反推算法，再批量生成

作者：@assbl777   频道：@aits666

用法一：喂样本，自动试常见算法
    python3 keygen_lab.py --pair "alice=3F2A9C1D8E4B7A60" --pair "bob=1C9D..." 
    python3 keygen_lab.py --pairs pairs.txt          # 每行 name=code
    python3 keygen_lab.py --pairs pairs.txt --salt "MySecret" --salt "v2"

用法二：算法已经逆出来了，只批量生成
    python3 keygen_lab.py --gen --algo md5 --salt SALT --len 16 --upper \
        --names alice bob carol

用法三：数值型序列号（纯数字）
    python3 keygen_lab.py --pairs pairs.txt --numeric

自检（确认引擎本身没坏）：
    python3 keygen_lab.py --selftest

原理：先穷举「名字的变形 × 盐的前后缀 × 哈希算法 × 输出截取方式」，
用全部样本同时命中来筛，一次命中就是真算法；全不命中说明有自定义变换或动态盐，
换 z3 约束求解（见文末 solve_with_z3 模板）或回静态分析。
"""

import argparse
import base64
import binascii
import hashlib
import itertools
import sys
import zlib

VERSION = "1.2  |  @assbl777 / @aits666"

SALT_WORDLIST = [
    "", "salt", "SALT", "Salt", "key", "KEY", "secret", "SECRET",
    "license", "LICENSE", "serial", "register", "reg", "app", "APP",
    "2023", "2024", "2025", "v1", "v2", "soft", "demo",
    "password", "pass", "token", "sign", "md5", "zaka",
]


# ---------------------------------------------------------------- 样本

def load_pairs(args):
    pairs = []
    for p in args.pair or []:
        if "=" not in p:
            raise SystemExit("--pair 格式应为 name=code ：%s" % p)
        name, code = p.split("=", 1)
        pairs.append((name.strip(), code.strip()))
    if args.pairs:
        with open(args.pairs, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if "=" in line:
                    n, c = line.split("=", 1)
                elif "\t" in line:
                    n, c = line.split("\t", 1)
                elif "," in line:
                    n, c = line.split(",", 1)
                else:
                    continue
                pairs.append((n.strip(), c.strip()))
    return pairs


# ---------------------------------------------------------------- 候选生成器

def name_variants(name):
    v = {
        "raw": name,
        "upper": name.upper(),
        "lower": name.lower(),
        "rev": name[::-1],
    }
    return v


def hash_funcs():
    return {
        "md5": lambda b: hashlib.md5(b).digest(),
        "sha1": lambda b: hashlib.sha1(b).digest(),
        "sha256": lambda b: hashlib.sha256(b).digest(),
    }


def encodes(digest):
    """把一个 digest 变成可能的字符串形态"""
    out = {}
    hx = digest.hex()
    out["hex"] = hx
    out["HEX"] = hx.upper()
    out["b64"] = base64.b64encode(digest).decode().rstrip("=")
    out["b32"] = base64.b32encode(digest).decode().rstrip("=")
    # 取前 N 字节转数字字符串
    as_int_le = int.from_bytes(digest[:8], "little")
    as_int_be = int.from_bytes(digest[:8], "big")
    out["int_le"] = str(as_int_le)
    out["int_be"] = str(as_int_be)
    out["dec8"] = str(int(hx[:8], 16))
    return out


def try_candidates(pairs, salts, strict=True):
    """
    返回命中的 (描述, 生成函数)
    strict=True  → 大小写也必须一致（注册码校验区分大小写时必须用这个）
    strict=False → 忽略大小写再试一轮
    """
    if not pairs:
        return []
    hits = []
    funcs = hash_funcs()

    first_name, first_code = pairs[0]
    first_code = first_code.strip()
    lengths = sorted({len(first_code), len(first_code) // 2, 8, 16, 32, 24, 20, 40, 64})
    lengths = [l for l in lengths if l > 0]

    combos = []
    for salt in salts:
        for order in ("name+salt", "salt+name", "salt+name+salt"):
            combos.append((salt, order))

    def norm(x):
        return x if strict else x.lower()

    for salt, order in combos:
        for vkey in ("raw", "upper", "lower", "rev"):
            for fname, ffunc in funcs.items():
                def build(name, salt=salt, order=order, vkey=vkey, ffunc=ffunc):
                    n = name_variants(name)[vkey]
                    if order == "name+salt":
                        raw = n + salt
                    elif order == "salt+name":
                        raw = salt + n
                    else:
                        raw = salt + n + salt
                    return ffunc(raw.encode("utf-8"))

                encs = encodes(build(first_name))
                for ekey, ev in encs.items():
                    for L in lengths:
                        if norm(ev[:L]) != norm(first_code):
                            continue
                        gen = lambda name, build=build, ekey=ekey, L=L: encodes(build(name))[ekey][:L]
                        if all(norm(gen(n)) == norm(c) for n, c in pairs):
                            if order == "name+salt":
                                shape = "{name}+%r" % salt
                            elif order == "salt+name":
                                shape = "%r+{name}" % salt
                            else:
                                shape = "%r+{name}+%r" % (salt, salt)
                            desc = "%s(%s:%s)[%s][:%d]%s" % (
                                fname, vkey, shape, ekey, L,
                                "" if strict else "  大小写不敏感")
                            hits.append((desc, gen))
                            if len(hits) >= 30:
                                return hits
    return hits


# ---------------------------------------------------------------- 数值型

def try_numeric(pairs):
    """纯数字序列号：试 crc32 / 字节和 / 字符和 的组合公式"""
    if not pairs:
        return []
    out = []
    tests = {
        "crc32(name)": lambda n: zlib.crc32(n.encode()),
        "sum(ord)": lambda n: sum(n.encode()),
        "len*1000+sum(ord)": lambda n: len(n) * 1000 + sum(n.encode()),
        "crc32(upper)": lambda n: zlib.crc32(n.upper().encode()),
        "int(md5[:4],16)": lambda n: int(hashlib.md5(n.encode()).hexdigest()[:4], 16),
        "int(sha1[:6],16)": lambda n: int(hashlib.sha1(n.encode()).hexdigest()[:6], 16),
    }
    for desc, f in tests.items():
        ok = True
        for n, c in pairs:
            try:
                v = f(n)
            except Exception:
                ok = False
                break
            if str(v) != c.strip():
                ok = False
                break
        if ok:
            out.append((desc, lambda n, f=f: str(f(n))))
    # 带模/带乘数的：v % k
    for desc, f in tests.items():
        for k in (1000, 10000, 100000, 1000000, 100000000, 9999):
            ok = all(str(f(n) % k) == c.strip() for n, c in pairs)
            if ok:
                out.append(("%s %% %d" % (desc, k), lambda n, f=f, k=k: str(f(n) % k)))
    return out


# ---------------------------------------------------------------- z3 模板

def solve_with_z3(pairs, per_char_bits=8):
    """
    自定义变换（逐字符加减乘、校验和约束）时用这个模板。
    pip install z3-solver

    把 check_ok / transform 换成你从反汇编里读出来的逻辑即可。
    这里给的是最常见的两种：逐字符变换 + 校验和等式。
    """
    try:
        from z3 import Solver, BitVec, BitVecVal, sat
    except ImportError:
        print("需要 z3：pip install z3-solver")
        return None

    name, code = pairs[0]
    s = Solver()
    # 例：code[i] = (name[i] * k1 + k2) & 0xFF
    k1 = BitVec("k1", 32)
    k2 = BitVec("k2", 32)
    for i, ch in enumerate(name[:min(len(name), len(code))]):
        s.add(BitVecVal(ord(code[i]), 32) == (BitVecVal(ord(ch), 32) * k1 + k2) & BitVecVal(0xFF, 32))
    if s.check() == sat:
        m = s.model()
        print("解出 k1=%s k2=%s" % (m[k1], m[k2]))
        return m
    print("这组约束无解，说明变换不是这个形状——回汇编看真实指令。")
    return None


# ---------------------------------------------------------------- 主流程

def fmt_pairs(pairs, gen, n=5):
    L = []
    for name in [p[0] for p in pairs][:n]:
        L.append("  %-20s → %s" % (name, gen(name)))
    return "\n".join(L)


def selftest():
    """构造一组已知算法的样本，确认引擎能找到它"""
    salt = "zaka"
    truth = lambda nm: hashlib.md5((nm + salt).encode()).hexdigest()[:16].upper()
    pairs = [(nm, truth(nm)) for nm in ("alice", "bob", "carol", "张三")]
    print("自检：真算法 = upper(md5(name + 'zaka')[:16])")
    hits = try_candidates(pairs, ["zaka", "nope"], strict=True)
    if not hits:
        print("  ✗ 未命中，引擎有问题")
        return 1
    desc, gen = hits[0]
    print("  ✓ 命中：%s" % desc)
    print(fmt_pairs(pairs, gen))
    return 0 if all(gen(n).lower() == c.lower() for n, c in pairs) else 1


def main():
    ap = argparse.ArgumentParser(
        description="注册码算法实验室  |  %s" % VERSION,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pair", action="append", help='样本 name=code，可多次')
    ap.add_argument("--pairs", help="样本文件，每行 name=code")
    ap.add_argument("--salt", action="append", help="额外候选盐，可多次")
    ap.add_argument("--numeric", action="store_true", help="只试纯数字序列号公式")
    ap.add_argument("--gen", action="store_true", help="只生成，不推断")
    ap.add_argument("--algo", default="md5", choices=["md5", "sha1", "sha256"])
    ap.add_argument("--len", type=int, default=16, help="截取长度（默认 16）")
    ap.add_argument("--upper", action="store_true", help="输出大写")
    ap.add_argument("--lower", action="store_true", help="输出小写")
    ap.add_argument("--names", nargs="*", default=[], help="批量生成用的名字")
    ap.add_argument("--out", help="生成结果写到文件（name,code 每行）")
    ap.add_argument("--selftest", action="store_true", help="跑自检")
    a = ap.parse_args()

    if a.selftest:
        return selftest()

    salts = list(SALT_WORDLIST)
    for s in a.salt or []:
        if s not in salts:
            salts.insert(0, s)

    if a.gen:
        f = hash_funcs()[a.algo]
        gen = lambda nm: (f((nm + (a.salt[0] if a.salt else "")).encode()).hex())[:a.len]
        rows = []
        for nm in a.names:
            code = gen(nm)
            if a.upper:
                code = code.upper()
            elif a.lower:
                code = code.lower()
            rows.append("%s,%s" % (nm, code))
            print("%-24s %s" % (nm, code))
        if a.out and rows:
            with open(a.out, "w", encoding="utf-8") as fh:
                fh.write("\n".join(rows) + "\n")
            print("\n已写入 %s（%d 条）" % (a.out, len(rows)))
        return 0

    pairs = load_pairs(a)
    if not pairs:
        ap.print_help()
        return 2
    print("样本 %d 组：%s" % (len(pairs), ", ".join("%s→%s" % (n, c) for n, c in pairs[:4])))

    if a.numeric:
        hits = try_numeric(pairs)
    else:
        hits = try_candidates(pairs, salts, strict=True)
        if not hits:
            hits = try_candidates(pairs, salts, strict=False)
    if not hits:
        if not a.numeric:
            print("\n常见算法全不命中。八成是下面之一：")
            print("  1. 有自定义逐字符变换（异或/查表/矩阵）→ 回汇编看循环体，用 solve_with_z3 建模")
            print("  2. 盐是动态的（从机器码/日期/接口下发）→ 先 trace 盐的来源")
            print("  3. 注册码不是算法生成，是服务端签发的 RSA 签名 → 只能伪造本地验签或改判断")
            print("  4. 样本里有 OCR 错字/大小写不一致 → 核对一遍原文")
        return 1

    print("\n命中 %d 个候选（用全部样本同时验证过）：" % len(hits))
    for i, (desc, gen) in enumerate(hits[:10], 1):
        print("\n[%d] %s" % (i, desc))
        print(fmt_pairs(pairs, gen))

    if a.names and hits:
        desc, gen = hits[0]
        print("\n批量生成（用 [1] 号算法）：")
        print(fmt_pairs([(n, "") for n in a.names], gen, n=len(a.names)))
        if a.out:
            with open(a.out, "w", encoding="utf-8") as fh:
                for n in a.names:
                    fh.write("%s,%s\n" % (n, gen(n)))
            print("已写入 %s" % a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
