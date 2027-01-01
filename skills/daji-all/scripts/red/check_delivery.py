#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_delivery.py —— 交付前自检（把 references/18-selfcheck.md 的清单变成可执行）

用法：
  python3 scripts/check_delivery.py [目录，默认 ..]

退出码：0 全通过；1 有"必须为零"的项不为零；2 有"应当存在"的项缺失
"""
import os
import re
import sys

MUST_ZERO = [
    (r"(?<![不无禁别勿])输出如下", "不得出现'某工具输出如下'（编造特征）"),
    (r"(?<![不无禁别勿])输出示例", "不得给出'输出示例'（编造特征）"),
    (r"!\[[^\]]*\]\(", "正文不得引用图片（纯文本自足）"),
    (r"TODO|FIXME|待补", "不得留 TODO"),
]

MUST_EXIST = [
    (r"\[T0\]", "至少出现 T0 标记", 5),
    (r"\[T1\]", "至少出现 T1 标记", 10),
    (r"未验证|未测|不可做", "边界声明", 8),
    (r"证伪|勘误", "被证伪的假设保留", 2),
    (r"下一步", "每条结论给下一步", 5),
]

SKIP_DIRS = {".git", "__pycache__", "node_modules"}


def walk(root):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fn in filenames:
            if fn.endswith((".md", ".txt")):
                p = os.path.join(dirpath, fn)
                if os.path.basename(p) == os.path.basename(__file__):
                    continue
                yield p


def main(argv):
    root = argv[0] if argv else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    files = sorted(walk(root))
    if not files:
        print("没有找到 .md/.txt")
        return 2

    text_cache = {}
    for p in files:
        try:
            text_cache[p] = open(p, encoding="utf-8").read()
        except UnicodeDecodeError:
            continue

    bad_zero = 0
    print("=" * 70)
    print("必须为零的项")
    print("=" * 70)
    for pattern, desc in MUST_ZERO:
        hits = [(p, i + 1, line.strip()[:70])
                for p, t in text_cache.items()
                for i, line in enumerate(t.splitlines())
                if re.search(pattern, line)]
        # 本文件自身与说明性文字里出现"输出如下"的引用不算
        NEG = ("不", "别", "禁", "应为空", "编造", "没有", "✗", "勿")
        hits = [h for h in hits if not any(w in h[2] for w in NEG)]
        status = "OK" if not hits else "FAIL(%d)" % len(hits)
        print("%-12s %s" % (status, desc))
        for h in hits[:5]:
            print("    %s:%d  %s" % (os.path.relpath(h[0], root), h[1], h[2]))
        bad_zero += len(hits)

    print("\n" + "=" * 70)
    print("应当存在的项")
    print("=" * 70)
    missing = 0
    for pattern, desc, minimum in MUST_EXIST:
        n = sum(len(re.findall(pattern, t)) for t in text_cache.values())
        ok = n >= minimum
        print("%-12s %-34s 实测 %d（下限 %d）" % ("OK" if ok else "LOW", desc, n, minimum))
        if not ok:
            missing += 1

    print("\n" + "=" * 70)
    print("文件规模")
    print("=" * 70)
    total = 0
    for p, t in sorted(text_cache.items()):
        n = len(t)
        total += n
        print("  %-46s %7d 字符  %5d 行" % (os.path.relpath(p, root), n, t.count("\n") + 1))
    print("  合计 %d 字符（%d 个文件）" % (total, len(text_cache)))

    print()
    if bad_zero:
        print("结果：%d 处'必须为零'项未通过" % bad_zero)
        return 1
    if missing:
        print("结果：%d 项'应当存在'未达标" % missing)
        return 2
    print("结果：全部通过")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
