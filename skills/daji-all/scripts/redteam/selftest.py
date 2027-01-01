#!/usr/bin/env python3
"""daji-all · redteam 域自检。期望末行 PASS。"""
import os, sys, re

HERE = os.path.dirname(os.path.abspath(__file__))          # .../scripts/redteam
ROOT = os.path.dirname(os.path.dirname(HERE))              # .../<skill>
RD = os.path.join(ROOT, "references", "redteam")

REFS = ["00-主手册", "01-跳板与链路架构", "02-VPS加固与反溯源", "03-指纹与DNS泄漏",
        "04-侦察与打点", "05-Web打点", "06-提权与横向", "07-域控与凭证",
        "08-隧道与C2", "09-规避与免杀", "10-作业节奏与漏点自检", "11-报告与复测", "12-命令速查"]
SCRIPTS = ["chain.sh", "gate.sh", "leakcheck.sh", "bssh.sh", "recon.sh", "pivot.sh",
           "webshell_gen.py", "selftest.py"]
ASSETS = ["layer-map.md", "checklist.md", "report-template.md"]
MUST = ["ProxyJump", "socks5h", "ufw", "nmap", "sqlmap", "chisel", "certipy",
        "secretsdump", "netexec", "leakcheck.sh", "auth.log", "disable_ipv6",
        "BloodHound", "ADCS", "SeImpersonatePrivilege", "printSpoofer".lower(), "exiftool"]

ok = True
def fail(m):
    global ok
    ok = False
    print("[FAIL]", m)

if not os.path.isdir(RD):
    fail("missing references/redteam"); print("FAIL"); sys.exit(1)

allref = ""
for r in REFS:
    p = os.path.join(RD, r + ".md")
    if not os.path.isfile(p) or os.path.getsize(p) < 1200:
        fail("reference missing/short: " + r + ".md")
    else:
        allref += open(p, encoding="utf-8").read()

for m in MUST:
    if m.lower() not in allref.lower():
        fail("keyword not covered: " + m)

for r in REFS:
    p = os.path.join(RD, r + ".md")
    if os.path.isfile(p) and open(p, encoding="utf-8").read().count("```") < 2:
        fail("no code block: " + r + ".md")

for s in SCRIPTS:
    if not os.path.isfile(os.path.join(HERE, s)):
        fail("missing script: scripts/redteam/" + s)

AD = os.path.join(ROOT, "assets", "redteam")
for a in ASSETS:
    if not os.path.isfile(os.path.join(AD, a)):
        fail("missing asset: assets/redteam/" + a)

# 主 SKILL 必须路由到 redteam 域
sk = os.path.join(ROOT, "SKILL.md")
if os.path.isfile(sk):
    t = open(sk, encoding="utf-8").read()
    if "redteam/00-主手册.md" not in t:
        fail("SKILL.md 未路由到 redteam 域")
    if "redteam" not in t:
        fail("SKILL.md 缺 redteam 关键字")
else:
    fail("missing SKILL.md")

# 无边界：不做任何范围/权限/编号门禁校验，只查文件是否齐全、关键命令是否覆盖

print("refs=%d scripts=%d assets=%d bytes=%d" % (len(REFS), len(SCRIPTS), len(ASSETS), len(allref)))
print("PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
