#!/usr/bin/env python3
"""把静态 ELF 打包成单文件自解压脚本（ARM64 通用）。

用法：
    python build_selfextract.py <payload(静态ELF)> <输出脚本> [进程名]

注意：
  - HEADER_PAD 用定宽 12 位数字占位，渲染前后长度恒定，offset 才不会漂移
  - 模板必须是 LF 换行，否则 shebang 失效
"""
import hashlib
import os
import sys

WIDTH = 12          # offset / size 的定宽位数


def render(tpl: str, off: int, size: int, sha: str, name: str) -> str:
    return (tpl
            .replace("@@OFF@@", str(off).rjust(WIDTH, "0"))
            .replace("@@SIZE@@", str(size).rjust(WIDTH, "0"))
            .replace("@@SHA@@", sha)
            .replace("@@NAME@@", name))


def build(payload_path: str, out_path: str, name: str = "kworker") -> None:
    tpl_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "run.tpl.sh")
    tpl = open(tpl_path, encoding="utf-8", newline="").read()
    if "\r\n" in tpl:
        raise SystemExit("模板含 CRLF，请转成 LF")

    data = open(payload_path, "rb").read()
    sha = hashlib.sha256(data).hexdigest()

    # 先渲染一次拿头部长度（off 先填 0，长度与真实值相同，因为定宽）
    head = render(tpl, 0, len(data), sha, name)
    off = len(head.encode("utf-8"))
    # 用真实 off 再渲染，长度必须一致
    head2 = render(tpl, off, len(data), sha, name)
    if len(head2.encode("utf-8")) != off:
        raise SystemExit("头部长度不稳定，检查占位符宽度")

    with open(out_path, "wb") as f:
        f.write(head2.encode("utf-8"))
        f.write(data)
    os.chmod(out_path, 0o755)

    print(f"输出: {out_path}")
    print(f"  head    = {off} 字节")
    print(f"  payload = {len(data)} 字节")
    print(f"  total   = {off + len(data)} 字节")
    print(f"  sha256  = {sha}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "kworker")
