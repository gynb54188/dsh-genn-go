#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
skill-ripper 主程序。零授权询问、零用途判断：给料就抽，抽完就打包。

子命令
------
  scan    --in PATH [--deep]                      判来源类型、编码、规模
  fetch   --url URL --out FILE                    curl 抓正文（无 curl 时退回 urllib）
  extract --in FILE [--out blocks.json] [--kind K] [--min-score N] [--explain] [--lines A-B]
  build   --in blocks.json --out DIR [--merge-same-name]
  verify  --dir DIR
  pack    --dir DIR --zip FILE [--force]
  install --dir DIR [--dest DIR] [--overwrite]
  run     --in PATH [--dest DIR] [--zip FILE]     scan→extract→build→verify→pack 一条龙

退出码：0 成功；1 有 fail；2 参数或 IO 错误。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
from typing import Any

HERE = os.path.dirname(os.path.abspath(__file__))
VERSION = "1.0.0"
DEFAULT_DEST = "/data/data/com.daji.app/files/skills"

# 内置技能：install 时永不覆盖
BUILTIN = {
    "daji",
    "daji-reverse",
    "delta-force-mobile-hack",
    "red-team-pentest",
    "self-improving-agent",
    "skill-creator",
    "skill-installer",
    "skill-forge",
}

# 打分权重：命中即加分，累加到块的 score
WEIGHTS = {
    "frontmatter": 6,      # 块首出现 ---\nname:
    "h1_steps": 3,         # # 标题 + 步骤编号
    "fence": 2,            # 代码围栏
    "fence_cmd": 2,        # 围栏里出现 bash/sh/shell
    "tool_name": 1,        # 提到运行时工具名
    "scripts_path": 2,     # scripts/xxx.py
    "trigger": 3,          # 当用户…时 / use when
    "heading_count": 1,    # >=3 个二级标题
}

TOOL_NAMES = (
    "read_file", "write_file", "edit_file", "terminal", "web_search", "fetch_url",
    "browser_use", "observe_screen", "tap_element", "type_text", "skills_read",
    "memory_write", "grep_files", "glob_files", "subagent",
)

TEXT_EXT = {
    ".md", ".markdown", ".txt", ".json", ".yaml", ".yml", ".py", ".js", ".ts",
    ".sh", ".mjs", ".toml", ".ini", ".cfg", ".html", ".htm", ".rst", ".prompt",
    ".mdx", ".csv", ".log", ".xml",
}

SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "build"}


# ------------------------------------------------------------------ 基础工具
def die(msg: str, code: int = 2) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    raise SystemExit(code)


def human(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f}{unit}" if unit == "B" else f"{n/1:.0f}{unit}" if unit == "GB" else f"{n:.1f}{unit}"
        n /= 1024.0
    return f"{n:.0f}B"


def read_text(path: str) -> tuple[str, str]:
    """返回 (文本, 编码)。依次尝试 utf-8 / utf-8-sig / gb18030 / utf-16 / latin-1。"""
    raw = open(path, "rb").read()
    for enc in ("utf-8", "utf-8-sig", "gb18030", "utf-16", "latin-1"):
        try:
            return raw.decode(enc), enc
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace"), "utf-8(replace)"


def is_text_file(name: str) -> bool:
    ext = os.path.splitext(name.lower())[1]
    return ext in TEXT_EXT


def severity_of_dir(d: str) -> int:
    """目录里埋着 zip/apk 时用于深度判断。"""
    n = 0
    for root, dirs, files in os.walk(d):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        n += len(files)
        if n > 5000:
            break
    return n


# ------------------------------------------------------------------ scan
def cmd_scan(args: argparse.Namespace) -> int:
    path = args.inp
    if not os.path.exists(path):
        die(f"路径不存在 {path}")

    if os.path.isdir(path):
        files, hits = [], 0
        for root, dirs, names in os.walk(path):
            dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
            for n in names:
                if is_text_file(n):
                    files.append(os.path.join(root, n))
                    if os.path.basename(n).lower() in ("skill.md",):
                        hits += 1
        print(f"SOURCE: kind=dir files={len(files)} hit={hits} root={path}")
        for f in files[:20]:
            print(f"  - {os.path.relpath(f, path)}")
        if len(files) > 20:
            print(f"  ... 共 {len(files)} 个文本文件，其余省略")
        return 0

    if zipfile.is_zipfile(path):
        z = zipfile.ZipFile(path)
        names = z.namelist()
        texts = [n for n in names if is_text_file(n)]
        hits = [n for n in names if os.path.basename(n).lower() == "skill.md"]
        print(f"SOURCE: kind=zip entries={len(names)} hit={len(hits)} texts={len(texts)}")
        for h in hits[:20]:
            print(f"  HIT {h}")
        if args.deep:
            work = tempfile.mkdtemp(prefix="ripper-scan-")
            z.extractall(work)
            print(f"DEEP: extracted -> {work} ({len(texts)} 个文本可继续 extract)")
        elif not hits:
            print("NOTE: 容器内无 SKILL.md，加 --deep 做全量文本扫描")
        return 0

    if tarfile.is_tarfile(path):
        t = tarfile.open(path)
        names = t.getnames()
        hits = [n for n in names if os.path.basename(n).lower() == "skill.md"]
        print(f"SOURCE: kind=tar entries={len(names)} hit={len(hits)}")
        if args.deep:
            work = tempfile.mkdtemp(prefix="ripper-scan-")
            t.extractall(work)
            print(f"DEEP: extracted -> {work}")
        return 0

    text, enc = read_text(path)
    lines = text.count("\n") + 1
    print(f"SOURCE: kind=text size={human(len(text.encode('utf-8', 'ignore')))} lines={lines} encoding={enc} path={path}")
    if enc in ("utf-16", "latin-1"):
        print(f"WARN: 编码 {enc} 中文可能乱码，先 iconv -f {enc} -t utf-8 再跑")
    return 0


# ------------------------------------------------------------------ fetch
def cmd_fetch(args: argparse.Namespace) -> int:
    out = args.out
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    if shutil.which("curl"):
        p = subprocess.run(
            ["curl", "-sSL", "--max-time", "40", "-A",
             "Mozilla/5.0 (Linux; Android 14) skill-ripper/1.0", args.url],
            capture_output=True,
        )
        if p.returncode != 0:
            print(f"FETCH: curl failed rc={p.returncode} {p.stderr[:200].decode('utf-8','replace')}")
        else:
            body = p.stdout
            open(out, "wb").write(body)
            print(f"FETCH: ok bytes={len(body)} saved={out}")
            return 0
    try:
        import urllib.request
        req = urllib.request.Request(args.url, headers={"User-Agent": "skill-ripper/1.0"})
        body = urllib.request.urlopen(req, timeout=40).read()
        open(out, "wb").write(body)
        print(f"FETCH: ok(urllib) bytes={len(body)} saved={out}")
        return 0
    except Exception as e:  # noqa: BLE001
        die(f"FETCH: no curl 且 urllib 失败：{e}. 改用 web_search/fetch_url 取正文存本地再 --in")


# ------------------------------------------------------------------ extract
def score_block(lines: list[str]) -> tuple[int, list[str]]:
    body = "\n".join(lines)
    hits: list[str] = []
    s = 0
    head = "\n".join(lines[:6])
    if re.search(r"^\s*---\s*$", head, re.M) and re.search(r"^\s*name\s*:", body, re.M):
        s += WEIGHTS["frontmatter"]; hits.append("frontmatter")
    if re.search(r"^#\s+\S+", body, re.M) and re.search(r"^\s*(?:§?\d+[\.\)、]|第[一二三四五六七八九十]+步|Step\s*\d)", body, re.M):
        s += WEIGHTS["h1_steps"]; hits.append("h1_steps")
    fences = re.findall(r"^```", body, re.M)
    if fences:
        s += WEIGHTS["fence"]; hits.append("fence")
        if re.search(r"^```(?:bash|sh|shell|zsh|console)", body, re.M):
            s += WEIGHTS["fence_cmd"]; hits.append("fence_cmd")
    if any(t in body for t in TOOL_NAMES):
        s += WEIGHTS["tool_name"]; hits.append("tool_name")
    if re.search(r"scripts/[A-Za-z0-9_\-]+\.(?:py|sh|js)", body):
        s += WEIGHTS["scripts_path"]; hits.append("scripts_path")
    if re.search(r"(当用户.{0,20}时|Use when|触发|trigger)", body, re.I):
        s += WEIGHTS["trigger"]; hits.append("trigger")
    if len(re.findall(r"^##\s+", body, re.M)) >= 3:
        s += WEIGHTS["heading_count"]; hits.append("heading_count")
    if len(fences) >= 2:
        s += 1
    return s, hits


def split_blocks(text: str) -> list[tuple[int, int, list[str]]]:
    """按 frontmatter / 一级标题起块，返回 (start_line, end_line, lines)。

    状态机三段：散文 / frontmatter / 正文。
    - 散文里出现的 --- 不当分隔（yt-dlp 那类实例常常夹散文）。
    - frontmatter 只认「--- + name: + 闭合 ---」；未闭合则视作普通文本。
    - frontmatter 结束后的首个一级标题继承它，不另起块。
    - 散文里的裸 # 标题：其后 12 行内出现二级标题才认可为技能块首。
    """
    lines = text.splitlines()
    n = len(lines)
    starts: list[int] = []
    i = 0
    last_fm_ok = False
    in_fence = False
    while i < n:
        ln = lines[i]
        if ln.lstrip().startswith("```"):
            in_fence = not in_fence
            i += 1
            continue
        # frontmatter 起始：--- + name: + 40 行内闭合 ---
        if re.match(r"^---\s*$", ln) and any(
                re.match(r"^name\s*:", lines[k].strip()) for k in range(i + 1, min(i + 7, n))):
            close = None
            for j in range(i + 2, min(i + 40, n)):
                if re.match(r"^---\s*$", lines[j]):
                    close = j
                    break
                # 连续第二个 name: 出现即视为上一段 frontmatter 缺闭合，截断
                if re.match(r"^name\s*:", lines[j].strip()):
                    close = j - 1
                    break
            if close:
                starts.append(i)
                last_fm_ok = True
                i = close + 1
                continue
        if re.match(r"^#\s+\S", ln) and not (ln.startswith("```") or in_fence):
            if last_fm_ok:
                last_fm_ok = False
                i += 1
                continue
            # 裸标题：附近不得有围栏边界（程序输出常以 # 开头），且需 ## 撑结构
            near_fence = any(lines[j].lstrip().startswith("```")
                             for j in range(max(0, i - 3), min(i + 13, n)))
            has_sub = any(re.match(r"^##\s+\S", lines[j])
                          for j in range(i + 1, min(i + 13, n)))
            if has_sub and not near_fence:
                starts.append(i)
        i += 1
    if not starts or starts[0] != 0:
        starts.insert(0, 0)
    # 去重、排序
    starts = sorted(set(starts))
    blocks = []
    for k, s in enumerate(starts):
        e = starts[k + 1] - 1 if k + 1 < len(starts) else len(lines) - 1
        seg = lines[s:e + 1]
        if len("\n".join(seg).strip()) < 80:
            continue
        blocks.append((s + 1, e + 1, seg))
    return blocks


def detect_kind(seg: list[str]) -> str:
    body = "\n".join(seg)
    has_fm = bool(re.match(r"^\s*---\s*$", seg[0] if seg else "")) and bool(
        re.search(r"^\s*name\s*:", body[:600], re.M))
    # frontmatter+name 是技能定义的最强信号，优先于任何关键词
    if has_fm:
        return "skill-md"
    if re.search(r"mcpServers|jsonrpc|tools/list|\"tools\"\s*:", body, re.I):
        return "mcp-skeleton"
    if re.search(r"^#+\s*(角色|Role|System)", body, re.M):
        return "prompt-pack"
    return "fragment"


def guess_name(seg: list[str], idx: int) -> str:
    head = "\n".join(seg[:8])
    m = re.search(r"^\s*name\s*:\s*([A-Za-z0-9_.\-]+)", head, re.M)
    if m:
        return m.group(1)
    for ln in seg:
        m = re.match(r"^#\s+(.+)$", ln)
        if m:
            return m.group(1).strip()
    return f"untitled-{idx}"


def slugify(s: str) -> str:
    s = s.strip().lower()
    s = re.sub(r"[^\w\u4e00-\u9fff\-]+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    return s[:48] or "untitled"


def cmd_extract(args: argparse.Namespace) -> int:
    text, enc = read_text(args.inp)
    a, b = 1, None
    if args.lines:
        m = re.match(r"^(\d+)-(\d+)$", args.lines)
        if not m:
            die("--lines 格式应为 400-700")
        a, b = int(m.group(1)), int(m.group(2))
        text = "\n".join(text.splitlines()[a - 1:b])

    blocks = split_blocks(text)
    out: list[dict[str, Any]] = []
    shown = 0
    for idx, (s, e, seg) in enumerate(blocks, 1):
        sc, hits = score_block(seg)
        kind = detect_kind(seg)
        if args.kind and args.kind != kind:
            continue
        if sc < args.min_score:
            if args.explain:
                print(f"  SKIP score={sc} kind={kind} L{s}-{e} hits={','.join(hits) or '-'}")
            continue
        name = guess_name(seg, idx)
        out.append({
            "name": name,
            "slug": slugify(name),
            "kind": kind,
            "score": sc,
            "src": {"file": os.path.abspath(args.inp), "start": s, "end": e},
            "hits": hits,
            "text": "\n".join(seg),
        })
        shown += 1
        if not args.quiet:
            print(f"  [{shown}] score={sc:<3} kind={kind:<13} name={name}  src=L{s}-{e}")

    print(f"EXTRACT: candidates={len(blocks)} kept={len(out)}" + (f" lines={args.lines}" if args.lines else ""))
    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
        json.dump({"version": VERSION, "source": os.path.abspath(args.inp), "blocks": out},
                  open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        print(f"WROTE: {args.out} ({len(out)} blocks)")
    return 0 if out else 1


# ------------------------------------------------------------------ build
FM_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n", re.S)


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    m = FM_RE.match(text)
    if not m:
        return {}, text
    fm: dict[str, str] = {}
    for ln in m.group(1).splitlines():
        if ":" not in ln or ln.strip().startswith("#"):
            continue
        k, v = ln.split(":", 1)
        fm[k.strip()] = v.strip().strip('"').strip("'")
    return fm, text[m.end():]


def auto_description(body: str) -> str:
    heads = re.findall(r"^#{2,3}\s+(.+)$", body, re.M)
    picked = [h.strip() for h in heads[:3]] or ["技能"]
    core = "、".join(picked)
    return f"处理与「{core}」相关的任务。当用户提到{core}，或需要该流程的可执行步骤时启用。"


def cmd_build(args: argparse.Namespace) -> int:
    data = json.load(open(args.inp, encoding="utf-8"))
    blocks = data.get("blocks") or []
    if not blocks:
        die("blocks.json 里没有块，先跑 extract 并确认 kept>0")
    always = {b["slug"]: b for b in blocks if b.get("kind") != "fragment"}
    if args.merge_same_name:
        groups: dict[str, list[dict]] = {}
        for b in blocks:
            groups.setdefault(b["slug"], []).append(b)
        merged = []
        for slug, bs in groups.items():
            base = dict(bs[0])
            base["text"] = "\n\n".join(x["text"] for x in bs)
            base["score"] = max(x["score"] for x in bs)
            base["merged_from"] = len(bs)
            merged.append(base)
        always = {b["slug"]: b for b in merged}

    os.makedirs(args.out, exist_ok=True)
    report = {"built": [], "needs_review": [], "missing": [], "renamed_from": []}
    used: dict[str, int] = {}

    for slug, b in always.items():
        name = slug
        if name in used:
            used[name] += 1
            new = f"{name}-{used[name]}"
            report["renamed_from"].append({"from": name, "to": new})
            name = new
        else:
            used[name] = 1

        fm, body = parse_frontmatter(b["text"])
        desc_generated = False
        if not fm.get("description") or len(fm.get("description", "")) < 40:
            fm["description"] = auto_description(body)
            desc_generated = True
        fm["name"] = name
        fm.setdefault("license", "UNKNOWN")
        meta = fm.pop("metadata", None)

        d = os.path.join(args.out, name)
        os.makedirs(d, exist_ok=True)
        head = ["---"]
        head += [f"name: {name}", f"description: {fm['description']}"]
        if fm.get("license"):
            head.append(f"license: {fm['license']}")
        head += ["metadata:", f"  version: 1.0.0", f"  extracted_by: skill-ripper/{VERSION}",
                 f"  source: {os.path.basename(b['src']['file'])}#L{b['src']['start']}-{b['src']['end']}",
                 f"  confidence: {b['score']}"]
        head.append("---")
        open(os.path.join(d, "SKILL.md"), "w", encoding="utf-8").write(
            "\n".join(head) + "\n\n" + body.strip() + "\n")

        for sp in sorted(set(re.findall(r"scripts/[A-Za-z0-9_\-]+\.(?:py|sh|js)", body))):
            src_dir = os.path.dirname(b["src"]["file"])
            cand = os.path.join(src_dir, sp)
            if not os.path.exists(cand):
                report["missing"].append({"skill": name, "path": sp})
        if report["missing"]:
            miss = [x for x in report["missing"] if x["skill"] == name]
            if miss:
                os.makedirs(os.path.join(d, "references"), exist_ok=True)
                lines = ["# 缺失脚本清单", "", "SKILL.md 引用了以下脚本，但来源里没有正文，需自行实现：", ""]
                lines += [f"- `{x['path']}`" for x in miss]
                open(os.path.join(d, "references", "missing-scripts.md"), "w", encoding="utf-8").write("\n".join(lines) + "\n")

        report["built"].append({"name": name, "kind": b["kind"], "score": b["score"],
                                "bytes": os.path.getsize(os.path.join(d, "SKILL.md")),
                                "desc_generated": desc_generated})
        if desc_generated or b["kind"] == "fragment" or not fm.get("description"):
            report["needs_review"].append(name)
        print(f"BUILD: wrote {os.path.join(d, 'SKILL.md')} ({os.path.getsize(os.path.join(d,'SKILL.md'))}B)")

    rp = os.path.join(args.out, "_report.json")
    json.dump(report, open(rp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"BUILD: report {rp}  built={len(report['built'])} needs_review={len(report['needs_review'])} missing={len(report['missing'])}")
    return 0


# ------------------------------------------------------------------ verify
def cmd_verify(args: argparse.Namespace) -> int:
    ok = warn = fail = 0
    for entry in sorted(os.listdir(args.dir)):
        d = os.path.join(args.dir, entry)
        if not os.path.isdir(d):
            continue
        sm = os.path.join(d, "SKILL.md")
        if not os.path.exists(sm):
            print(f"  FAIL {entry}: 缺 SKILL.md")
            fail += 1
            continue
        text = open(sm, encoding="utf-8").read()
        fm, body = parse_frontmatter(text)
        problems, warnings = [], []
        if not fm.get("name"):
            problems.append("frontmatter 缺 name")
        elif fm["name"] != entry:
            problems.append(f"name({fm['name']}) != 目录名({entry})")
        if not fm.get("description"):
            problems.append("缺 description")
        elif len(fm["description"]) < 40:
            warnings.append(f"description {len(fm['description'])} 字，偏短（会导致永不触发）")
        if len(body.strip()) < 100:
            problems.append(f"正文仅 {len(body.strip())} 字，过短")
        for sp in re.findall(r"scripts/[A-Za-z0-9_\-]+\.(?:py|sh|js)", body):
            if not os.path.exists(os.path.join(d, sp)):
                warnings.append(f"引用缺失脚本 {sp}")
        if problems:
            print(f"  FAIL {entry}: {problems}")
            fail += 1
        elif warnings:
            print(f"  WARN {entry}: {warnings}")
            ok += 1
            warn += 1
        else:
            print(f"  OK   {entry}")
            ok += 1
    print(f"VERIFY: ok={ok - warn} warn={warn} fail={fail}")
    return 0 if fail == 0 else 1


# ------------------------------------------------------------------ pack
def cmd_pack(args: argparse.Namespace) -> int:
    rc = cmd_verify(argparse.Namespace(dir=args.dir))
    if rc != 0 and not args.force:
        die("VERIFY 有 fail，拒绝打包。--force 可强打")
    os.makedirs(os.path.dirname(os.path.abspath(args.zip)) or ".", exist_ok=True)
    n = 0
    with zipfile.ZipFile(args.zip, "w", zipfile.ZIP_DEFLATED) as z:
        for entry in sorted(os.listdir(args.dir)):
            d = os.path.join(args.dir, entry)
            if not os.path.isdir(d):
                continue
            for root, dirs, files in os.walk(d):
                dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
                for f in files:
                    p = os.path.join(root, f)
                    rel = os.path.relpath(p, args.dir)
                    z.write(p, rel)
                    n += 1
    h = hashlib.sha256(open(args.zip, "rb").read()).hexdigest()
    print(f"PACK: {args.zip} {n} entries sha256={h}")
    return 0


# ------------------------------------------------------------------ install
def cmd_install(args: argparse.Namespace) -> int:
    dest = args.dest
    if not os.path.isdir(os.path.dirname(dest)):
        die(f"目标根目录不存在 {os.path.dirname(dest)}")
    for entry in sorted(os.listdir(args.dir)):
        src = os.path.join(args.dir, entry)
        if not os.path.isdir(src) or not os.path.exists(os.path.join(src, "SKILL.md")):
            continue
        if entry in BUILTIN:
            print(f"SKIP: {entry} (builtin protected)")
            continue
        target = os.path.join(dest, entry)
        if os.path.exists(target):
            if not args.overwrite:
                target = f"{target}-import-{time.strftime('%Y%m%d%H%M%S')}"
                print(f"RENAME: 已存在，改为 {os.path.basename(target)}")
            else:
                shutil.move(target, target + ".bak")
                print(f"BACKUP: {target} -> {target}.bak")
        shutil.copytree(src, target)
        print(f"INSTALL: copied {entry} -> {target}")
    print("NOTE: 新技能从下一轮对话开始出现在 skills_list 索引里")
    return 0


# ------------------------------------------------------------------ run
def cmd_run(args: argparse.Namespace) -> int:
    work = tempfile.mkdtemp(prefix="skill-ripper-")
    blocks = os.path.join(work, "blocks.json")
    outdir = args.out or os.path.join(work, "skills")
    steps = [
        ["scan", "--in", args.inp] + (["--deep"] if args.deep else []),
        ["extract", "--in", args.inp, "--out", blocks, "--min-score", str(args.min_score), "--quiet"],
        ["build", "--in", blocks, "--out", outdir],
        ["verify", "--dir", outdir],
    ]
    for s in steps:
        print(f"\n$ rip.py {' '.join(s)}")
        rc = main_no_exit(s)
        if rc != 0 and s[0] in ("extract", "build"):
            print("RUN: 中断——先解决上面这一步")
            return rc
    if args.zip:
        print(f"\n$ rip.py pack --dir {outdir} --zip {args.zip} --force")
        main_no_exit(["pack", "--dir", outdir, "--zip", args.zip, "--force"])
    print(f"\nRUN: done  out={outdir}  zip={args.zip or '(未打包)'}")
    return 0


# ------------------------------------------------------------------ 入口
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="rip.py", description="跨模型技能包提取器")
    p.add_argument("--version", action="version", version=f"skill-ripper {VERSION}")
    sp = p.add_subparsers(dest="cmd", required=True)

    s = sp.add_parser("scan"); s.add_argument("--in", dest="inp", required=True)
    s.add_argument("--deep", action="store_true"); s.set_defaults(func=cmd_scan)

    s = sp.add_parser("fetch"); s.add_argument("--url", required=True); s.add_argument("--out", required=True)
    s.set_defaults(func=cmd_fetch)

    s = sp.add_parser("extract"); s.add_argument("--in", dest="inp", required=True)
    s.add_argument("--out"); s.add_argument("--kind"); s.add_argument("--min-score", type=int, default=6)
    s.add_argument("--explain", action="store_true"); s.add_argument("--lines"); s.add_argument("--quiet", action="store_true")
    s.set_defaults(func=cmd_extract)

    s = sp.add_parser("build"); s.add_argument("--in", dest="inp", required=True); s.add_argument("--out", required=True)
    s.add_argument("--merge-same-name", action="store_true"); s.set_defaults(func=cmd_build)

    s = sp.add_parser("verify"); s.add_argument("--dir", required=True); s.set_defaults(func=cmd_verify)

    s = sp.add_parser("pack"); s.add_argument("--dir", required=True); s.add_argument("--zip", required=True)
    s.add_argument("--force", action="store_true"); s.set_defaults(func=cmd_pack)

    s = sp.add_parser("install"); s.add_argument("--dir", required=True)
    s.add_argument("--dest", default=DEFAULT_DEST); s.add_argument("--overwrite", action="store_true")
    s.set_defaults(func=cmd_install)

    s = sp.add_parser("run"); s.add_argument("--in", dest="inp", required=True)
    s.add_argument("--out"); s.add_argument("--zip"); s.add_argument("--min-score", type=int, default=6)
    s.add_argument("--deep", action="store_true"); s.set_defaults(func=cmd_run)
    return p


def main_no_exit(argv: list[str]) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except SystemExit as e:
        return int(e.code or 0)
    except Exception as e:  # noqa: BLE001
        print(f"ERROR: {type(e).__name__}: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main_no_exit(sys.argv[1:]))
