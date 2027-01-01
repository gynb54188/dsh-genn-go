#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ipcheck.py — 出口 IP 与泄漏面自检

做四件事：
  1. 多源交叉验证当前出口 IP（单源可能被劫持或返缓存）
  2. 查归属：国家 / ASN / 是否机房 IP（机房段更容易被 WAF 整段封）
  3. 查 DNS 泄漏：出口 IP 的国家与 DNS 解析器国家不一致 = 泄漏
  4. 断言模式：--expect 指定一个 IP，不一致直接 exit 1（用于跳板切好后验证）

用法：
    python3 ipcheck.py                     # 人读
    python3 ipcheck.py --json              # 机读
    python3 ipcheck.py --expect 1.2.3.4    # 断言，不一致 exit 1
    python3 ipcheck.py --timeout 8         # 单源超时秒数

退出码：0 一致/正常；1 断言失败或全部源不可达
依赖：仅标准库。走代理时用 HTTP_PROXY / ALL_PROXY 环境变量。
"""
from __future__ import annotations

import argparse
import json
import ssl
import sys
import urllib.request

IP_SOURCES = [
    ("ipify",       "https://api.ipify.org?format=json", "ip"),
    ("ipinfo",      "https://ipinfo.io/json",            "ip"),
    ("ifconfig.me", "https://ifconfig.me/all.json",      "ip_addr"),
    ("myip",        "https://api.myip.com",              "ip"),
]

GEO_URL = "http://ip-api.com/json/{ip}?fields=status,country,countryCode,as,isp,org,query"

HOSTING_KW = ("hosting", "cloud", "server", "data center", "datacenter",
              "amazon", "google", "microsoft", "digitalocean", "linode",
              "ovh", "hetzner", "vultr", "contabo", "aliyun", "tencent")


def fetch_json(url: str, timeout: float):
    req = urllib.request.Request(url, headers={"User-Agent": "curl/8.5.0",
                                               "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout,
                                    context=ssl.create_default_context()) as r:
            return json.loads(r.read().decode("utf-8", "replace"))
    except Exception:
        return None


def collect_ips(timeout: float):
    out = {}
    for name, url, key in IP_SOURCES:
        data = fetch_json(url, timeout)
        out[name] = (data or {}).get(key)
    return out


def geo(ip: str, timeout: float):
    data = fetch_json(GEO_URL.format(ip=ip), timeout) or {}
    if data.get("status") != "success":
        return {}
    asn = data.get("as", "") or ""
    org = (data.get("org") or "") + " " + (data.get("isp") or "")
    blob = (asn + " " + org).lower()
    return {
        "country": data.get("country"),
        "countryCode": data.get("countryCode"),
        "asn": asn,
        "isp": data.get("isp"),
        "hosting": any(k in blob for k in HOSTING_KW),
    }


def dns_exit_ip(timeout: float):
    data = fetch_json("https://edns.ip-api.com/json", timeout) or {}
    return (data.get("dns") or {}).get("ip")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="出口 IP 与泄漏面自检")
    ap.add_argument("--json", action="store_true", help="JSON 输出")
    ap.add_argument("--expect", default=None, help="断言出口应为该 IP，不一致 exit 1")
    ap.add_argument("--timeout", type=float, default=8.0, help="单源超时秒数，默认 8")
    ap.add_argument("--no-dns", action="store_true", help="跳过 DNS 泄漏检测")
    a = ap.parse_args(argv)

    ips = collect_ips(a.timeout)
    alive = {k: v for k, v in ips.items() if v}
    if not alive:
        print("FAIL 所有 IP 源都不可达（检查网络或代理）")
        return 1

    uniq = sorted(set(alive.values()))
    consistent = len(uniq) == 1
    exit_ip = uniq[0] if consistent else None
    info = geo(exit_ip, a.timeout) if exit_ip else {}
    dns_ip = None if a.no_dns else dns_exit_ip(a.timeout)
    dns_geo = geo(dns_ip, a.timeout) if dns_ip else {}

    if a.json:
        print(json.dumps({
            "sources": ips,
            "consistent": consistent,
            "exit_ip": exit_ip,
            "geo": info,
            "dns_exit": dns_ip,
            "dns_country": dns_geo.get("countryCode"),
        }, ensure_ascii=False, indent=2))
    else:
        print("=" * 58)
        print("出口 IP 自检")
        print("=" * 58)
        for k, v in ips.items():
            print("  %-12s %s" % (k, v or "不可达"))
        if consistent:
            print("\n  出口 IP      %s  （%d 源一致）" % (exit_ip, len(alive)))
        else:
            print("\n  出口 IP      多源不一致：%s" % uniq)
            print("               说明链路有分流/劫持，或某源返了缓存")
        if info:
            print("  归属         %s / %s" % (info.get("country"), info.get("asn")))
            print("  类型         %s" % ("机房 IP（易被整段封）" if info["hosting"] else "住宅/企业 IP"))
            print("  运营商       %s" % info.get("isp"))
        if dns_ip:
            same = dns_geo.get("countryCode") and dns_geo.get("countryCode") == info.get("countryCode")
            print("  DNS 出口     %s  %s" % (dns_ip, "一致" if same else "★ 与 IP 归属不一致，存在 DNS 泄漏"))

    rc = 0
    if a.expect and exit_ip != a.expect:
        print("\nFAIL 期望出口 %s，实际 %s" % (a.expect, exit_ip))
        rc = 1
    if not consistent:
        rc = 1
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
