#!/usr/bin/env python3
"""校验 targets/*.md 的 YAML 头：字段齐全、枚举合法、待采集区非空。"""
import glob
import os
import re
import sys

try:
    import yaml
except ImportError:
    print("缺 pyyaml，跳过 YAML 解析")
    sys.exit(0)

REQUIRED = ("game", "pkg", "engine", "abi", "so", "ac", "ac_version",
            "android", "page_size", "risk", "verified_at")
RISK = {"低", "中", "高", "极高"}
FENCE = re.compile(r"^```yaml\s*$(.*?)^```\s*$", re.S | re.M)

errs, warns, n = [], [], 0
for path in sorted(glob.glob(os.path.join("targets", "*.md"))):
    if os.path.basename(path).startswith("_"):
        continue
    n += 1
    text = open(path, encoding="utf-8").read()
    m = FENCE.search(text)
    if not m:
        errs.append(f"{path}: 无 yaml 头")
        continue
    try:
        d = yaml.safe_load(m.group(1))
    except Exception as e:
        errs.append(f"{path}: yaml 解析失败 {e}")
        continue
    miss = [k for k in REQUIRED if k not in d]
    if miss:
        errs.append(f"{path}: 缺字段 {miss}")
    if d.get("risk") not in RISK:
        errs.append(f"{path}: risk 非法 {d.get('risk')}")
    if "待采集" not in text:
        errs.append(f"{path}: 缺『待采集』区")
    else:
        seg = text.split("待采集", 1)[1]
        if not re.search(r"\[ \]", seg):
            errs.append(f"{path}: 待采集区无清单项")
    if "authority" not in text:
        warns.append(f"{path}: 数据表缺 authority 列")

for e in errs:
    print("[ERROR]", e)
for w in warns:
    print("[WARN ]", w)
print(f"检查 {n} 份 profile：{len(errs)} 错误，{len(warns)} 警告")
sys.exit(1 if errs else 0)
