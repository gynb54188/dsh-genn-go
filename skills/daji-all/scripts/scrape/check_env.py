#!/usr/bin/env python3
"""
check_env.py — daji 抓取技能包环境诊断

只读，不改任何东西。逐项检查并给出「坏了怎么修」的命令。

    python check_env.py
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

OK = "\033[32m✅\033[0m"
NO = "\033[31m❌\033[0m"
WARN = "\033[33m⚠️\033[0m"

CHROME_CANDIDATES = (
    "/usr/local/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/opt/google/chrome/chrome",
    "/snap/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
)

rows: list[tuple[str, str, str]] = []


def check(name: str, ok: bool | None, detail: str, fix: str = "") -> None:
    mark = OK if ok else (WARN if ok is None else NO)
    rows.append((mark, name, detail + (f"  → 修复：{fix}" if (fix and not ok) else "")))


# 1 Python
check("Python 版本", sys.version_info >= (3, 10), sys.version.split()[0],
      "升级到 Python 3.10+")

# 2 核心包
pkgs = {
    "scrapling": "pip install 'scrapling[fetchers,rag]'",
    "lxml": "pip install lxml",
    "cssselect": "pip install cssselect",
    "orjson": "pip install orjson",
    "curl_cffi": "pip install 'scrapling[fetchers]'",
    "playwright": "pip install 'scrapling[fetchers]'",
    "patchright": "pip install 'scrapling[fetchers]'",
    "markdownify": "pip install markdownify",
    "anyio": "pip install 'scrapling[fetchers]'",
}
for mod, fix in pkgs.items():
    try:
        m = __import__(mod)
        ver = getattr(m, "__version__", "")
        check(f"包 {mod}", True, f"{ver}".strip() or "已安装")
    except Exception as exc:
        check(f"包 {mod}", False, str(exc)[:80], fix)

# 3 浏览器
env_path = os.environ.get("SCRAPLING_EXECUTABLE_PATH")
found = None
if env_path and Path(env_path).exists():
    found = env_path
else:
    for c in CHROME_CANDIDATES:
        if Path(c).exists():
            found = c
            break

if found:
    check("Chromium/Chrome", True, found)
else:
    check("Chromium/Chrome", False, "没找到（HTTP 通道不受影响，浏览器通道会失败）",
          "python -m patchright install chromium，或装 Chrome 后 export SCRAPLING_EXECUTABLE_PATH=/path/to/chrome")

# 4 playwright 缓存里的 chromium
cache = Path.home() / ".cache" / "ms-playwright"
if cache.exists():
    browsers = [p.name for p in cache.iterdir() if p.is_dir()]
    check("playwright 浏览器缓存", None, ", ".join(browsers[:6]) or "空")

# 5 技能自带 venv
skill_root = Path(__file__).resolve().parent.parent
venv = skill_root / ".venv"
check("技能自带 venv", venv.exists(), str(venv) if venv.exists() else "未创建",
      f"bash {skill_root / 'tools' / 'setup.sh'}")

# 6 可执行入口
zs = skill_root / "tools" / "zs"
check("zs 启动器", zs.exists() and os.access(zs, os.X_OK), str(zs),
      f"chmod +x {zs}")

# 7 当前解释器位置
check("当前解释器", True, sys.executable)

# 8 快速通道测试
try:
    from scrapling.fetchers import Fetcher
    r = Fetcher.get("https://quotes.toscrape.com/", timeout=20, stealthy_headers=True, impersonate="chrome")
    check("HTTP 通道实抓", r.status == 200 and len(r.css(".quote")) >= 10,
          f"HTTP {r.status}，{len(r.css('.quote'))} 条")
except Exception as exc:
    check("HTTP 通道实抓", False, str(exc)[:100], "检查网络/代理")

if found:
    try:
        os.environ.setdefault("SCRAPLING_EXECUTABLE_PATH", found)
        from scrapling.fetchers import StealthyFetcher
        r = StealthyFetcher.fetch("https://quotes.toscrape.com/js/", headless=True,
                                  network_idle=True, timeout=45000)
        check("浏览器通道实抓", r.status == 200 and len(r.css(".quote")) >= 10,
              f"HTTP {r.status}，{len(r.css('.quote'))} 条")
    except Exception as exc:
        check("浏览器通道实抓", False, str(exc)[:100], "跑一次 zs selftest -v 看细节")

width = max(len(r[1]) for r in rows) + 2
print("\ndaji 抓取技能包 · 环境诊断")
print("=" * 72)
for mark, name, detail in rows:
    print(f"{mark} {name.ljust(width)} {detail}")
print("=" * 72)
bad = [r for r in rows if r[0] == NO]
print(f"通过 {len(rows) - len(bad)}/{len(rows)}；{'有项目需要处理，见上方修复命令' if bad else '全部就绪'}")
sys.exit(1 if bad else 0)
