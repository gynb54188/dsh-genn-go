#!/usr/bin/env python3
"""知识库结构校验：链接、前置块、代码围栏、表格列数、疑似臆造内容。

用法：
    python tools/verify_kb.py [--root .] [--strict]

退出码：0 通过；1 有错误；--strict 下警告也算失败。
"""
import argparse
import os
import re
import sys

SKIP_DIRS = {"ref", ".git", "node_modules", "__pycache__"}
FRONT_KEYS = ("适用版本", "时效", "核对日期")
LINK_RE = re.compile(r"\[[^\]]+\]\(([^)]+)\)")
FENCE_RE = re.compile(r"^```")


def iter_md(root):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fn in filenames:
            if fn.endswith(".md"):
                yield os.path.join(dirpath, fn)


def check_file(path, root):
    errs, warns = [], []
    with open(path, encoding="utf-8") as f:
        text = f.read()
    lines = text.splitlines()
    rel = os.path.relpath(path, root)

    # 1) 代码围栏成对
    fences = sum(1 for ln in lines if FENCE_RE.match(ln))
    if fences % 2:
        errs.append(f"{rel}: 代码围栏数量为奇数（{fences}）")

    # 2) 前置块（core/engines/genres/launch/features/targets 下的正文）
    if os.sep + "ref" + os.sep not in path and not rel.startswith("ref"):
        if any(rel.startswith(p) for p in ("core/", "engines/", "genres/", "launch/", "features/")):
            head = "\n".join(lines[:12])
            missing = [k for k in FRONT_KEYS if k not in head]
            if missing:
                warns.append(f"{rel}: 前置块缺 {','.join(missing)}")

    # 3) 相对链接可解析
    for m in LINK_RE.finditer(text):
        target = m.group(1).split("#")[0].strip()
        if not target or target.startswith(("http://", "https://", "mailto:")):
            continue
        resolved = os.path.normpath(os.path.join(os.path.dirname(path), target))
        if not os.path.exists(resolved):
            errs.append(f"{rel}: 链接失效 -> {target}")

    # 4) 表格列数一致性（同一表内）
    table = []
    for i, ln in enumerate(lines, 1):
        if ln.strip().startswith("|") and ln.strip().endswith("|"):
            # 忽略转义的 \| 与行内代码里的竖线
            cells = re.sub(r"`[^`]*`", "", ln).replace(r"\|", "")
            table.append((i, cells.count("|")))
        else:
            if len(table) >= 2:
                counts = {c for _, c in table}
                if len(counts) > 1:
                    warns.append(f"{rel}:{table[0][0]} 表格列数不一致 {sorted(counts)}")
            table = []

    # 5) 疑似臆造：profiles 里出现具体 0x 偏移
    if rel.startswith("targets" + os.sep) and not rel.endswith("_schema.md"):
        if re.search(r"0x[0-9a-fA-F]{2,}", text):
            warns.append(f"{rel}: 出现十六进制具体值，确认是否实测所得")

    return errs, warns


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    ap.add_argument("--strict", action="store_true")
    args = ap.parse_args()

    all_err, all_warn, n = [], [], 0
    for p in iter_md(args.root):
        n += 1
        e, w = check_file(p, args.root)
        all_err += e
        all_warn += w

    print(f"扫描 {n} 个 markdown 文件")
    for e in all_err:
        print(f"[ERROR] {e}")
    for w in all_warn:
        print(f"[WARN ] {w}")
    print(f"结果：{len(all_err)} 错误，{len(all_warn)} 警告")

    if all_err or (args.strict and all_warn):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
