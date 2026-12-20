#!/usr/bin/env python3
"""抽取 markdown 里的 ```c / ```cpp 代码块并做语法检查。

两种模式：
  1. 独立模式（默认）：每个块单独编译。适合"自带全部定义"的完整示例。
  2. 累积模式（--cumulative）：按文档顺序把前面的块拼到当前块前面，再编译。
     适合文档里的"片段块"——它们引用前文定义的 struct/函数（如 spring_t、vec3、
     elf_symbol_value），单独编译必然报未声明，但这不代表代码有错。

判定：一个块若能在累积模式下通过、在独立模式下失败，记为 FRAGMENT（正常），
      两种模式都失败才记为 FAIL（真问题）。

用法：
    python tools/check_codeblocks.py deepdive/*.md --clang <ndk clang> --cumulative
"""
import argparse
import os
import re
import subprocess
import sys
import tempfile

FENCE_OPEN = re.compile(r"^```(c|cpp|cc)\s*$")


def blocks(path):
    """返回 [(起始行, 结束行, 语言, 代码)]"""
    lines = open(path, encoding="utf-8").read().splitlines()
    out, cur, start, lang = [], None, 0, None
    for i, ln in enumerate(lines, 1):
        m = FENCE_OPEN.match(ln.strip())
        if m and cur is None:
            cur, start, lang = [], i, m.group(1)
        elif ln.strip() == "```" and cur is not None:
            out.append((start, i, lang, "\n".join(cur)))
            cur = None
        elif cur is not None:
            cur.append(ln)
    return out


def compile_snippet(cc, lang, code):
    suffix = ".c" if lang == "c" else ".cpp"
    std = ["-std=c11"] if lang == "c" else ["-std=c++17"]
    with tempfile.NamedTemporaryFile("w", suffix=suffix, delete=False, encoding="utf-8") as tf:
        tf.write(code)
        tmp = tf.name
    try:
        r = subprocess.run([cc, "-fsyntax-only", "-Wall", "-Wno-unused-function",
                            "-Wno-unused-variable", "-Wno-unused-parameter"] + std + [tmp],
                           capture_output=True, text=True)
        return r.returncode, r.stderr
    finally:
        os.unlink(tmp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--clang", default="clang")
    ap.add_argument("--cc", default="clang++")
    ap.add_argument("--cumulative", action="store_true",
                    help="把前序块拼进当前块再编译，用于验证片段块")
    args = ap.parse_args()

    total = fail = frag = env = 0
    for f in args.files:
        bs = blocks(f)
        prefix = []
        for (s, e, lang, code) in bs:
            total += 1
            cc = args.clang if lang == "c" else args.cc

            rc, err = compile_snippet(cc, lang, code)
            if rc == 0:
                prefix.append(code)
                continue

            if args.cumulative and prefix:
                joined = "\n\n".join(prefix + [code])
                rc2, err2 = compile_snippet(cc, lang, joined)
                if rc2 == 0:
                    frag += 1
                    print(f"[FRAG] {os.path.basename(f)}:{s}-{e} — 依赖前序块，累积编译通过")
                    prefix.append(code)
                    continue
                err = err2

            # 第三方头缺失（imgui.h 等）属环境限制，不是代码错误
            m = re.search(r"fatal error: '([^']+)' file not found", err)
            if m and not m.group(1).startswith(("sys/", "linux/", "asm/")) \
                    and "/" not in m.group(1):
                env += 1
                print(f"[ENV ] {os.path.basename(f)}:{s}-{e} — 缺第三方头 {m.group(1)}，跳过")
                prefix.append(code)
                continue

            fail += 1
            print(f"[FAIL] {os.path.basename(f)}:{s}-{e} ({lang})")
            print("\n".join(err.strip().splitlines()[:6]))
            prefix.append(code)

    print(f"共 {total} 个代码块：独立通过 {total - fail - frag - env}，片段 {frag}，环境跳过 {env}，失败 {fail}")
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
