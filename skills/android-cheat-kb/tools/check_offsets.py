#!/usr/bin/env python3
"""offsets.json 校验：字段完整性、枚举合法性、过期判定。

用法：
    python tools/check_offsets.py targets/offsets/com.xxx/1.2.3.json
    python tools/check_offsets.py --all targets/offsets

退出码：0 通过；1 有错误。
"""
import argparse
import json
import os
import sys
from datetime import date, datetime

TYPES = {"u8", "u16", "u32", "u64", "i32", "f32", "f64", "ptr", "vec3", "mat4"}
KINDS = {"static", "chain", "sig"}
AUTHORITY = {"client", "mixed", "server"}
REQUIRED = ("schema", "pkg", "game_version", "so", "so_crc", "page_size", "verified_at", "offsets")
STALE_DAYS = 90


def check_one(path):
    errs, warns = [], []
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except Exception as e:
        return [f"{path}: JSON 解析失败 {e}"], []

    for k in REQUIRED:
        if k not in data:
            errs.append(f"{path}: 缺字段 {k}")
    if data.get("schema") != 1:
        errs.append(f"{path}: schema 必须为 1")
    if data.get("page_size") not in (4096, 16384):
        warns.append(f"{path}: page_size={data.get('page_size')} 非常见值")

    va = data.get("verified_at", "")
    try:
        d = datetime.strptime(va, "%Y-%m-%d").date()
        if (date.today() - d).days > STALE_DAYS:
            warns.append(f"{path}: verified_at 超过 {STALE_DAYS} 天，标过期待核")
    except Exception:
        errs.append(f"{path}: verified_at 格式应为 YYYY-MM-DD")

    names = set()
    for i, o in enumerate(data.get("offsets", [])):
        tag = f"{path}#offsets[{i}]"
        name = o.get("name")
        if not name:
            errs.append(f"{tag}: 缺 name")
        elif name in names:
            errs.append(f"{tag}: name 重复 {name}")
        else:
            names.add(name)

        kind = o.get("kind")
        if kind not in KINDS:
            errs.append(f"{tag}: kind 非法 {kind}")
        elif kind == "static" and not o.get("offset"):
            errs.append(f"{tag}: static 缺 offset")
        elif kind == "chain" and not o.get("chain"):
            errs.append(f"{tag}: chain 缺 chain 数组")
        elif kind == "sig" and not o.get("sig"):
            errs.append(f"{tag}: sig 缺 sig 字符串")

        if o.get("type") not in TYPES:
            errs.append(f"{tag}: type 非法 {o.get('type')}")
        if o.get("authority") not in AUTHORITY:
            errs.append(f"{tag}: authority 非法 {o.get('authority')}")
        if o.get("verified") is not True:
            warns.append(f"{tag}: {name} 未实测（verified != true）")

    return errs, warns


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path", nargs="?")
    ap.add_argument("--all", dest="all_dir")
    args = ap.parse_args()

    files = []
    if args.all_dir:
        for dirpath, _, filenames in os.walk(args.all_dir):
            files += [os.path.join(dirpath, f) for f in filenames if f.endswith(".json")]
    elif args.path:
        files = [args.path]
    else:
        print("需要路径或 --all <dir>")
        return 1

    if not files:
        print("没有找到 json 文件（正常：尚未采集偏移）")
        return 0

    errs, warns = [], []
    for p in files:
        e, w = check_one(p)
        errs += e
        warns += w

    for e in errs:
        print(f"[ERROR] {e}")
    for w in warns:
        print(f"[WARN ] {w}")
    print(f"检查 {len(files)} 个文件：{len(errs)} 错误，{len(warns)} 警告")
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main())
