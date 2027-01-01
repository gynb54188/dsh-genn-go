#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""fpcheck.py — 指纹一致性自检（本地，不出网）

工具有固定的指纹：默认 UA、TLS 库版本、请求头顺序、Accept-Language、时区。
这些换 IP 换不掉。本脚本把本机这些"硬指纹"列出来，并给出与目标地区是否自洽的判断。

检查项：
  1. curl 版本与 TLS 后端（决定 JA3 大类）
  2. 系统默认 UA（python-urllib / curl / wget 各是什么）
  3. 代理环境变量（http_proxy / https_proxy / all_proxy / no_proxy）
  4. 系统时区与语言（Accept-Language 的来源）
  5. DNS 配置（是否走本地解析器）

用法：
    python3 fpcheck.py
    python3 fpcheck.py --json
    python3 fpcheck.py --expect-country US     # 断言时区/语言与目标国家自洽

退出码：0 无明显冲突；1 断言不符或有高风险项
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time

RISK = []


def sh(cmd, timeout=6):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return (p.stdout or p.stderr).strip()
    except Exception:
        return ""


def check_curl():
    path = shutil.which("curl")
    if not path:
        return {"present": False}
    ver = sh(["curl", "--version"])
    lines = ver.splitlines()
    head = lines[0] if lines else ""
    m = re.search(r"curl (\d+\.\d+\.\d+)", head)
    libs = lines[1] if len(lines) > 1 else ""
    tls = "openssl" if "OpenSSL" in libs else ("schannel" if "Schannel" in libs else
                                               ("securetransport" if "SecureTransport" in libs else "unknown"))
    h2 = "HTTP2" in libs
    return {"present": True, "path": path, "version": m.group(1) if m else "?",
            "tls_backend": tls, "http2": h2, "libs": libs}


def check_default_ua():
    ua = {}
    ua["python-urllib"] = "Python-urllib/%s" % platform.python_version()
    if shutil.which("curl"):
        ua["curl"] = "curl/%s" % (check_curl().get("version") or "?")
    if shutil.which("wget"):
        v = sh(["wget", "--version"]).splitlines()
        m = re.search(r"GNU Wget (\d+\.\d+)", v[0] if v else "")
        ua["wget"] = "Wget/%s" % (m.group(1) if m else "?")
    return ua


def check_proxy_env():
    keys = ["http_proxy", "https_proxy", "all_proxy", "no_proxy",
            "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]
    return {k: os.environ[k] for k in keys if os.environ.get(k)}


def check_locale():
    tz = time.tzname
    off = -time.timezone // 3600 if time.daylight == 0 else -(time.timezone) // 3600
    lang = os.environ.get("LANG") or os.environ.get("LC_ALL") or "未设置"
    return {"tzname": list(tz), "utc_offset_hours": off, "lang": lang}


def check_dns():
    try:
        with open("/etc/resolv.conf", encoding="utf-8", errors="replace") as f:
            servers = [ln.split()[1] for ln in f
                       if ln.strip().startswith("nameserver") and len(ln.split()) > 1]
    except OSError:
        servers = []
    return {"servers": servers, "count": len(servers)}


def judge(curl, ua, proxy, locale, dns, expect_country):
    risks = []

    if curl.get("present"):
        if curl["tls_backend"] == "openssl":
            risks.append(("MED", "curl 用 OpenSSL，JA3 与浏览器差异明显；打 Web 目标前换 curl_cffi 或真实浏览器"))
        if not curl.get("http2"):
            risks.append(("LOW", "curl 未编入 HTTP/2，请求特征与浏览器不同（浏览器全走 h2）"))
    else:
        risks.append(("LOW", "本机无 curl，指纹检查不完整"))

    if not proxy:
        risks.append(("HIGH", "未设置任何代理环境变量，直接出网的请求会暴露真实 IP"))
    if "no_proxy" not in {k.lower() for k in proxy}:
        risks.append(("MED", "未设置 no_proxy，本地回环请求可能被代理绕一圈"))

    if locale["lang"] in ("未设置", "C", "POSIX"):
        risks.append(("MED", "LANG 未设置，HTTP 客户端可能不发 Accept-Language，是工具特征"))

    if dns["count"] == 0:
        risks.append(("LOW", "读不到 resolv.conf，DNS 走法未知"))
    elif all(s.startswith(("127.", "10.", "192.168.", "172.")) for s in dns["servers"]):
        risks.append(("MED", "DNS 只指向内网/本地解析器；走代理时若不强制远程解析会泄漏真实解析出口"))

    # 目标国家 → 允许的 UTC 偏移（多时区国家给一个范围）
    TZ_MAP = {
        "CN": (8, 8), "HK": (8, 8), "TW": (8, 8), "SG": (8, 8), "JP": (9, 9),
        "KR": (9, 9), "US": (-8, -5), "CA": (-8, -3), "GB": (0, 1),
        "DE": (1, 1), "FR": (1, 1), "NL": (1, 1), "RU": (2, 12),
        "AU": (8, 11), "IN": (5, 6), "BR": (-5, -3), "AE": (4, 4),
    }
    span = TZ_MAP.get((expect_country or "").upper())
    if span and not (span[0] <= locale["utc_offset_hours"] <= span[1]):
        want = ("UTC%+d" % span[0]) if span[0] == span[1] else ("UTC%+d~%+d" % span)
        risks.append(("HIGH", "时区偏移 %+d 与目标国家 %s（%s）不一致"
                      % (locale["utc_offset_hours"], expect_country, want)))

    return risks


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="指纹一致性自检（本地）")
    ap.add_argument("--json", action="store_true", help="JSON 输出")
    ap.add_argument("--expect-country", default=None, help="目标国家代码，如 CN / US / JP")
    a = ap.parse_args(argv)

    curl = check_curl()
    ua = check_default_ua()
    proxy = check_proxy_env()
    locale = check_locale()
    dns = check_dns()
    risks = judge(curl, ua, proxy, locale, dns, a.expect_country)

    report = {"curl": curl, "default_ua": ua, "proxy_env": proxy,
              "locale": locale, "dns": dns, "risks": risks}

    if a.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print("=" * 62)
        print("指纹一致性自检（本地，不出网）")
        print("=" * 62)
        if curl.get("present"):
            print("  curl         %s  tls=%s  http2=%s"
                  % (curl["version"], curl["tls_backend"], curl["http2"]))
        else:
            print("  curl         未安装")
        print("  默认 UA      " + " | ".join("%s → %s" % (k, v) for k, v in ua.items()))
        print("  代理环境     " + (str(proxy) if proxy else "无（★ 裸奔）"))
        print("  时区         %s  UTC%+d" % ("/".join(locale["tzname"]), locale["utc_offset_hours"]))
        print("  语言         %s" % locale["lang"])
        print("  DNS          %s" % (", ".join(dns["servers"]) or "读不到"))
        print()
        if not risks:
            print("  结论  无明显冲突")
        else:
            print("  风险项 %d 条：" % len(risks))
            for lvl, msg in risks:
                print("    [%s] %s" % (lvl, msg))

    high = [r for r in risks if r[0] == "HIGH"]
    return 1 if high else 0


if __name__ == "__main__":
    raise SystemExit(main())
