#!/usr/bin/env python3
"""可验证性统计 (口径见 references/13-coverage-and-verification.md §12.1)

用法:
    python3 check.py <文件或目录> [更多路径...] [--json]

统计 [T0]/[T1]/[T2]/[T3] 标记的断言数量，并计算:
    可当场复核率 = T1 / (T0+T1+T2+T3)
    规范级可查率 = T0 / (T0+T1+T2+T3)

退出码: 0=正常; 2=未发现任何标记(说明文件没有分层, 不可作为工程资料交付)

口径说明(与 §0.4 的差异): 本脚本统计全文中标记"出现次数", 包含叙述性复述。
对本次交付件实测 51 次, 而 §0.4 统计的断言数为 45 条, 差额 6 次全部来自
附录 E 对 T0/T1/T2/T3 的复述引用。比较历史数字时用 --json 并扣除复述项。
"""
import json
import re
import sys
from pathlib import Path

MARK = re.compile(r"\[(T[0-3])\]")
SUFFIXES = {".txt", ".md"}


def collect(paths):
    files = []
    for p in map(Path, paths):
        if p.is_dir():
            files.extend(sorted(f for f in p.rglob("*") if f.suffix.lower() in SUFFIXES))
        elif p.is_file():
            files.append(p)
        else:
            print(f"跳过不存在的路径: {p}", file=sys.stderr)
    return files


def count(text):
    c = {"T0": 0, "T1": 0, "T2": 0, "T3": 0}
    for m in MARK.finditer(text):
        c[m.group(1)] += 1
    return c


def main(argv):
    as_json = "--json" in argv
    paths = [a for a in argv if not a.startswith("-")]
    if not paths:
        print(__doc__.strip())
        return 1

    files = collect(paths)
    if not files:
        print("没有可统计的文件", file=sys.stderr)
        return 2

    total = {"T0": 0, "T1": 0, "T2": 0, "T3": 0}
    rows = []
    for f in files:
        try:
            c = count(f.read_text(encoding="utf-8", errors="replace"))
        except OSError as exc:
            print(f"读取失败 {f}: {exc}", file=sys.stderr)
            continue
        for k in total:
            total[k] += c[k]
        if sum(c.values()):
            rows.append((str(f), c))

    grand = sum(total.values())
    if grand == 0:
        print("未发现 [T0]-[T3] 标记: 该文件没有证据分层, 不能作为可验证资料交付。")
        return 2

    t1_rate = total["T1"] / grand
    t0_rate = total["T0"] / grand

    if as_json:
        print(json.dumps({
            "files": len(files),
            "counts": total,
            "total": grand,
            "local_reproducible_rate": round(t1_rate, 4),
            "standard_checkable_rate": round(t0_rate, 4),
        }, ensure_ascii=False, indent=2))
        return 0

    print("=" * 62)
    print("证据分层统计")
    print("=" * 62)
    print(f"{'文件':<40}{'T0':>5}{'T1':>5}{'T2':>5}{'T3':>5}")
    print("-" * 62)
    for name, c in rows:
        label = Path(name).name
        if len(label) > 38:
            label = label[:35] + "..."
        print(f"{label:<40}{c['T0']:>5}{c['T1']:>5}{c['T2']:>5}{c['T3']:>5}")
    print("-" * 62)
    print(f"{'合计':<40}{total['T0']:>5}{total['T1']:>5}{total['T2']:>5}{total['T3']:>5}")
    print()
    print(f"断言总数        : {grand}")
    print(f"可当场复核率 T1 : {t1_rate:.1%}  ({total['T1']}/{grand})")
    print(f"规范级可查率 T0 : {t0_rate:.1%}  ({total['T0']}/{grand})")
    print(f"工程性指标      : {(total['T0'] + total['T1']) / grand:.1%}  (T0+T1 占比)")
    print()
    print("提示: 数据类结论须带采集日期; 过期数字应重跑而非引用。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
