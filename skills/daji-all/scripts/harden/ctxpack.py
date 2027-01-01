#!/usr/bin/env python3
# ctxpack.py — 技能包上下文压缩器（纯标准库，无第三方依赖）
# 用法:
#   python3 ctxpack.py pack SKILL.md references/ -o .ctx/hardening.ctx
#   python3 ctxpack.py expand .ctx/hardening.ctx --section 03
#   python3 ctxpack.py stat .ctx/hardening.ctx
# 判据: pack 后 print CTX_OK <原字节> -> <压缩后字节> (<节省率>)

import io
import os
import re
import sys

# ---------- 压缩规则 ----------
# 保留：代码块、表格行、命令、参数值、判据行
# 丢弃：纯说明段落、原理叙述

KEEP_MARKERS = ("判据", "判", "期望", "命令", "```", "|", "→", "->")
DROP_PREFIX = ("###", "####")  # 子标题压成一行
MAX_PARA = 0  # 非关键段落全丢（0=不保留）


def is_code_block(line):
    return line.strip().startswith("```")


def is_table_row(line):
    return line.strip().startswith("|") and line.strip().endswith("|")


def is_heading(line):
    return line.lstrip().startswith("#")


def is_cmd(line):
    s = line.strip()
    return (s.startswith("$") or s.startswith("python3") or s.startswith("sh ")
            or s.startswith("apktool") or s.startswith("apksigner")
            or s.startswith("adb") or s.startswith("busybox")
            or s.startswith("curl") or s.startswith("readelf")
            or s.startswith("objdump") or s.startswith("nm "))


def split_sections(text):
    """按 ## 一级标题切段，返回 [(标题, 内容)]。"""
    out = []
    cur_title = "PREAMBLE"
    cur = []
    for line in text.split("\n"):
        if line.startswith("## "):
            if cur:
                out.append((cur_title, "\n".join(cur)))
            cur_title = line
            cur = [line]
        else:
            cur.append(line)
    if cur:
        out.append((cur_title, "\n".join(cur)))
    return out


def compress_section(title, body):
    """压缩单段：保留代码块/表格/命令/判据，丢弃长说明。"""
    lines = body.split("\n")
    keep = []
    in_code = False
    para_buf = []
    para_len = 0

    def flush_para():
        nonlocal para_buf, para_len
        if para_buf:
            # 段落里有判据/命令关键词才留首行
            joined = " ".join(para_buf)
            if any(m in joined for m in ("判据", "期望", "失败", "处置")):
                keep.append(para_buf[0])
            para_buf = []
            para_len = 0

    for line in lines:
        # 代码块整体保留
        if is_code_block(line):
            flush_para()
            in_code = not in_code
            keep.append(line)
            continue
        if in_code:
            keep.append(line)
            continue
        # 表格整体保留
        if is_table_row(line):
            flush_para()
            keep.append(line)
            continue
        # 标题保留
        if is_heading(line):
            flush_para()
            keep.append(line)
            continue
        if not line.strip():
            flush_para()
            continue
        # 命令行保留
        if is_cmd(line):
            flush_para()
            keep.append(line)
            continue
        # 判据/失败/处置行保留
        # 只有带明确判据/失败/处置语义的行才保留
        if any(m in line for m in ("判据：", "判据:", "失败分支", "处置：", "处置:", "→", "未实测")):
            flush_para()
            keep.append(line)
            continue
        # 其余进段落缓冲，超长丢弃
        para_buf.append(line)
        para_len += 1
        if para_len > MAX_PARA:
            para_buf = []
            para_len = 0

    flush_para()
    return "\n".join(keep)


def pack(paths, out_path):
    texts = []
    for p in paths:
        if os.path.isdir(p):
            for f in sorted(os.listdir(p)):
                if f.endswith(".md"):
                    texts.append((os.path.join(p, f), io.open(os.path.join(p, f), encoding="utf-8").read()))
        elif os.path.isfile(p):
            texts.append((p, io.open(p, encoding="utf-8").read()))

    total_in = sum(len(t.encode()) for _, t in texts)
    chunks = []
    for name, text in texts:
        for title, body in split_sections(text):
            c = compress_section(title, body)
            if c.strip():
                chunks.append("<!-- %s :: %s -->\n%s" % (name, title.strip("# "), c))

    merged = "\n\n".join(chunks)
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    io.open(out_path, "w", encoding="utf-8").write(merged)

    out_size = len(merged.encode())
    save = 100.0 * (1 - out_size / total_in) if total_in else 0
    print("CTX_OK %d -> %d (%.1f%% 节省)" % (total_in, out_size, save))
    return 0


def expand(ctx_path, section=None):
    text = io.open(ctx_path, encoding="utf-8").read()
    if section:
        blocks = re.split(r"<!-- .*? -->\n", text)
        heads = re.findall(r"<!-- .*? -->", text)
        for h, b in zip(heads, blocks[1:]):
            if section in h:
                print(b.rstrip())
        return 0
    print(text)
    return 0


def stat(ctx_path):
    t = io.open(ctx_path, encoding="utf-8").read()
    lines = t.count("\n") + 1
    code = t.count("```") // 2
    tables = sum(1 for l in t.split("\n") if is_table_row(l))
    print("文件: %s" % ctx_path)
    print("字节: %d  行: %d" % (len(t.encode()), lines))
    print("代码块: %d  表格行: %d" % (code, tables))
    print("STAT_OK")
    return 0


def main():
    if len(sys.argv) < 2:
        print(__doc__ or "usage")
        return 2
    cmd = sys.argv[1]
    if cmd == "pack":
        args = [a for a in sys.argv[2:] if not a.startswith("-")]
        out = ".ctx/out.ctx"
        if "-o" in sys.argv:
            out = sys.argv[sys.argv.index("-o") + 1]
        if not args:
            print("usage: ctxpack.py pack <path...> -o <out.ctx>")
            return 2
        return pack(args, out)
    if cmd == "expand":
        path = sys.argv[2]
        sec = None
        if "--section" in sys.argv:
            sec = sys.argv[sys.argv.index("--section") + 1]
        return expand(path, sec)
    if cmd == "stat":
        return stat(sys.argv[2])
    print("cmd 只接受 pack|expand|stat")
    return 2


if __name__ == "__main__":
    sys.exit(main())
