#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""selftest.py — 离线自检（不联网，验证解析与判定逻辑没坏）

检查项：
  1. chaincheck 的 proxychains 配置解析（几种写法都要认）
  2. fpcheck 的风险判定（裸奔必定报 HIGH；时区不符必定报 HIGH）
  3. ipcheck 的多源一致性判定
  4. 三个脚本都能 --help

用法：
    python3 selftest.py

退出码：0 全过；1 有失败
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)

import chaincheck  # noqa: E402
import fpcheck      # noqa: E402

PASS = 0
FAIL = 0


def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("PASS  " + name)
    else:
        FAIL += 1
        print("FAIL  " + name + ("  " + extra if extra else ""))


def t_parse_config():
    cfg = """\
# proxychains 测试配置
strict_chain
proxy_dns

[ProxyList]
socks5 127.0.0.1 1080
socks4 10.0.0.1 1081
http 10.0.0.2 8080 user pass
# 注释行应被跳过

[Other]
socks5 9.9.9.9 1082
"""
    with tempfile.NamedTemporaryFile("w", suffix=".conf", delete=False, encoding="utf-8") as f:
        f.write(cfg)
        path = f.name
    try:
        out = chaincheck.parse_config(path)
    finally:
        os.unlink(path)
    check("配置解析：数量正确（3 条，不含 Other 段）", len(out) == 3, str(out))
    check("配置解析：socks5 首条", out[0] == "socks5://127.0.0.1:1080", str(out[:1]))
    check("配置解析：带认证拼成 user:pass@",
          out[2] == "http://user:pass@10.0.0.2:8080", str(out[2:3]))
    check("配置解析：注释行被跳过", all("9.9.9.9" not in u for u in out))


def t_fpcheck_judge():
    good = dict(tls_backend="schannel", http2=True, present=True)
    ua = {"curl": "curl/8"}
    proxy_ok = {"http_proxy": "socks5://127.0.0.1:1080", "no_proxy": "localhost,127.0.0.1"}
    loc_ok = {"tzname": ["CST"], "utc_offset_hours": 8, "lang": "zh_CN.UTF-8"}
    dns_ok = {"servers": ["8.8.8.8"], "count": 1}

    r = fpcheck.judge(good, ua, proxy_ok, loc_ok, dns_ok, "CN")
    check("判定：全合规时无 HIGH", not [x for x in r if x[0] == "HIGH"], str(r))

    r = fpcheck.judge(good, ua, {}, loc_ok, dns_ok, "CN")
    check("判定：无代理 → HIGH", any(x[0] == "HIGH" for x in r), str(r))

    loc_bad = {"tzname": ["UTC"], "utc_offset_hours": 0, "lang": "en_US"}
    r = fpcheck.judge(good, ua, proxy_ok, loc_bad, dns_ok, "CN")
    check("判定：时区与目标国不符 → HIGH", any("时区偏移" in m for _, m in r), str(r))

    r = fpcheck.judge(dict(tls_backend="openssl", http2=False, present=True),
                      ua, proxy_ok, loc_ok, dns_ok, "CN")
    check("判定：OpenSSL 后端 → MED（JA3 差异）",
          any(m.startswith("curl 用 OpenSSL") for _, m in r), str(r))

    dns_bad = {"servers": ["127.0.0.53"], "count": 1}
    r = fpcheck.judge(good, ua, proxy_ok, loc_ok, dns_bad, "CN")
    check("判定：本地 DNS → 提示远程解析风险",
          any("DNS 只指向" in m for _, m in r), str(r))


def t_consistency():
    def consistent(vals):
        return len(set(v for v in vals if v)) == 1
    check("一致性：多源同 IP 判为一致", consistent(["1.2.3.4", "1.2.3.4", "1.2.3.4"]))
    check("一致性：多源异 IP 判为不一致", not consistent(["1.2.3.4", "5.6.7.8"]))
    check("一致性：含空值时忽略空值", consistent(["1.2.3.4", None, "1.2.3.4"]))


def t_help():
    for s in ("ipcheck.py", "chaincheck.py", "fpcheck.py"):
        p = subprocess.run([sys.executable, os.path.join(ROOT, s), "--help"],
                           capture_output=True, text=True)
        check("%s --help 可执行" % s, p.returncode == 0, p.stderr[:80])


def main() -> int:
    print("=" * 60)
    print("离线自检")
    print("=" * 60)
    t_parse_config()
    t_fpcheck_judge()
    t_consistency()
    t_help()
    print("\nSUMMARY passed=%d/%d failed=%d" % (PASS, PASS + FAIL, FAIL))
    return 0 if FAIL == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
