#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""run_all.py —— 一键跑完所有可执行章节，输出通过/失败表

用法：
  python3 run_all.py                     # 跑全部（缺 ATT&CK 数据会跳过并提示）
  python3 run_all.py --attack-file ~/rk2/refs/enterprise-attack.json
  python3 run_all.py --only v_crypto v_ja3

退出码：0 全通过；1 有失败；2 环境缺依赖
"""
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))

STEPS = [
    ("v_crypto.py",  ["--bench"], "加密链：MD4/RC4/RC4-HMAC/PBKDF2/CTS/string2key"),
    ("v_ticket.py",  [],          "票据容器：DER 布局与逐字段偏移"),
    ("v_ntlmssp.py", ["--fuzz", "5000"], "NTLMSSP：构造/偏移/清位/fuzz"),
    ("v_ja3.py",     [],          "TLS：ClientHello 偏移与 JA3"),
    ("v_proto.py",   [],          "协议：LDAP/DNS/SMB2/日志匹配"),
    ("v_math.py",    [],          "数学：速率/容量/最短路"),
    ("v_attack.py",  [],          "ATT&CK：字段迁移与覆盖"),
    ("v_env.py",     [],          "环境：能力矩阵（在目标机跑）"),
]


def main(argv):
    only = None
    if "--only" in argv:
        only = argv[argv.index("--only") + 1:]
    attack_file = None
    if "--attack-file" in argv:
        attack_file = argv[argv.index("--attack-file") + 1]

    rows = []
    print("=" * 78)
    for name, args, desc in STEPS:
        if only and name not in only:
            continue
        path = os.path.join(HERE, name)
        if not os.path.exists(path):
            rows.append((name, "MISSING", desc, 0.0))
            continue
        cmd = [sys.executable, path] + args
        if name == "v_attack.py" and attack_file:
            cmd += ["--file", attack_file]
        t0 = time.time()
        p = subprocess.run(cmd, capture_output=True, cwd=HERE)
        dt = time.time() - t0
        out = p.stdout.decode(errors="replace")
        status = "OK" if p.returncode == 0 else ("SKIP" if p.returncode == 2 and "找不到" in out
                                                 else "FAIL(%d)" % p.returncode)
        rows.append((name, status, desc, dt))
        if p.returncode not in (0, 2):
            print("---- %s 失败输出（末尾 20 行）----" % name)
            print("\n".join(out.strip().splitlines()[-20:]))

    print("\n%-16s %-10s %-6s %s" % ("脚本", "状态", "耗时", "覆盖内容"))
    print("-" * 78)
    for name, status, desc, dt in rows:
        print("%-16s %-10s %-6.2fs %s" % (name, status, dt, desc))
    bad = [r for r in rows if r[1].startswith("FAIL") or r[1] == "MISSING"]
    print("\n合计 %d 项，失败 %d 项" % (len(rows), len(bad)))
    if bad:
        print("失败清单: " + ", ".join(r[0] for r in bad))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
