#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
skill-ripper 自测：造合成语料，打 8 条断言，证明抽得准、包得对、装得上。

跑法：  python3 scripts/selftest.py
期望：  SUMMARY passed=8/8
退出码：全过 0，有失败 1
临时目录会在结束时清理；不碰真实技能根目录（install 用临时 dest）。
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
RIP = os.path.join(HERE, "rip.py")
PY = sys.executable or "python3"

FIXTURE = """# 某模型的长篇输出（含技能包混在散文里）

上一段是闲聊，不该被抽成技能。这里只是铺垫文字，没有任何结构。

---

name: net-recon-helper
description: 对授权目标做被动资产梳理与端口判定。当用户提到子域枚举、端口扫描、指纹识别、资产表整理时启用。

# net-recon-helper

## §0 先取资产

```bash
subfinder -d {{DOMAIN}} -all -silent > subs.txt
```

## §1 端口

```bash
nmap -sS -sV -p- {{HOST}} -oA out/nmap
```

## §2 产出

资产表 JSON，字段 host/port/product/version。

---

name: shard-uploader
description: 把大文件分片上传并把失败分片重试。当用户提到分片上传、断点续传、大文件投递、失败重试时启用。

# shard-uploader

## 流程

```bash
python3 scripts/shard.py --file {{FILE}} --chunk 4M --retry 3
```

## 判据

回包 code=0 且服务端合并校验 sha256 一致。
中间夹一段散文，不该单独成块。

---

name: 中文技能·测试
description: 处理中文命名的技能块，验证 slug 归一与目录名一致性检查是否正常工作。

# 中文技能·测试

## 步骤

1. 读入
2. 归一
3. 输出

```bash
echo ok
```
"""


def run(args, **kw):
    p = subprocess.run([PY, RIP] + args, capture_output=True, text=True, timeout=120, **kw)
    return p.returncode, (p.stdout or "") + (p.stderr or "")


results: list[tuple[bool, str, str]] = []


def check(cond: bool, label: str, detail: str = "") -> None:
    results.append((bool(cond), label, detail))


def main() -> int:
    tmp = tempfile.mkdtemp(prefix="ripper-selftest-")
    try:
        src = os.path.join(tmp, "dump.md")
        open(src, "w", encoding="utf-8").write(FIXTURE)

        # 1 scan
        rc, out = run(["scan", "--in", src])
        check(rc == 0 and "kind=text" in out and "encoding=utf-8" in out, "scan 识别文本来源与编码", out.strip()[:160])

        # 2 extract
        blocks = os.path.join(tmp, "blocks.json")
        rc, out = run(["extract", "--in", src, "--out", blocks, "--min-score", "6"])
        data = json.load(open(blocks, encoding="utf-8")) if os.path.exists(blocks) else {"blocks": []}
        check(rc == 0 and len(data["blocks"]) == 3, "extract 抽出 3 个块、不误抽散文", out.strip().splitlines()[-1] if out else "")

        # 3 中文 name 被保留、slug 归一
        names = [b["slug"] for b in data["blocks"]]
        check(any("中文" in n for n in names), "中文 name 归一为合法 slug", ",".join(names))

        # 4 build
        outdir = os.path.join(tmp, "skills")
        rc, out = run(["build", "--in", blocks, "--out", outdir])
        built = sorted(d for d in os.listdir(outdir) if os.path.isdir(os.path.join(outdir, d)))
        check(rc == 0 and len(built) == 3, "build 生成 3 个技能目录", ",".join(built))

        # 5 frontmatter 重写且 name == 目录名
        ok = True
        for d in built:
            t = open(os.path.join(outdir, d, "SKILL.md"), encoding="utf-8").read()
            if f"name: {d}" not in t:
                ok = False
        check(ok, "每个 SKILL.md 的 name 与目录名一致")

        # 6 缺脚本被记录
        rep = json.load(open(os.path.join(outdir, "_report.json"), encoding="utf-8"))
        check(any("shard.py" in m["path"] for m in rep["missing"]), "缺失脚本记入 report 与 references")

        # 7 verify 与 pack
        rc, out = run(["verify", "--dir", outdir])
        zpath = os.path.join(tmp, "pack.zip")
        rc2, out2 = run(["pack", "--dir", outdir, "--zip", zpath])
        okp = rc2 == 0 and os.path.exists(zpath) and "sha256=" in out2
        check(rc == 0 and okp, "verify 全过且 pack 产出 zip", out.strip().splitlines()[-1])

        # 8 install 到临时 dest，builtin 不覆盖
        dest = os.path.join(tmp, "destroot")
        os.makedirs(os.path.join(dest, "skill-creator"), exist_ok=True)
        open(os.path.join(dest, "skill-creator", "SKILL.md"), "w").write("builtin")
        before = open(os.path.join(dest, "skill-creator", "SKILL.md")).read()
        rc, out = run(["install", "--dir", outdir, "--dest", dest])
        after = open(os.path.join(dest, "skill-creator", "SKILL.md")).read()
        installed = [d for d in os.listdir(dest) if d not in ("skill-creator",)]
        check(rc == 0 and before == after and len(installed) >= 3, "install 落位且内置技能未被覆盖", f"installed={len(installed)}")

        # 9 run 一条龙（额外一条，不占 8 条口径）
        onepass = os.path.join(tmp, "onepass")
        rc, out = run(["run", "--in", src, "--out", onepass, "--zip", os.path.join(tmp, "onepass.zip")])
        check(rc == 0 and os.path.exists(os.path.join(tmp, "onepass.zip")), "run 一条龙产出 zip", out.strip().splitlines()[-1])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    passed = sum(1 for ok, _, _ in results if ok)
    for ok, label, detail in results:
        print(f"{'PASS' if ok else 'FAIL'}  {label}" + (f"   [{detail}]" if detail and not ok else ""))
    print(f"SUMMARY passed={passed}/{len(results)}")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
