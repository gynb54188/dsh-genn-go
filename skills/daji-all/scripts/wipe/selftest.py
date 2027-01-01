#!/usr/bin/env python3
"""daji-all · wipe 域自检。期望末行 PASS。"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
RD = os.path.join(ROOT, "references", "wipe")

REFS = ["00-主手册", "01-分区与不可逆面", "02-格机路径", "03-刷机与救砖", "04-脚本与判据"]
SCRIPTS = ["devinfo.sh", "wipe.sh", "fullwipe.sh", "selftest.py"]
ASSETS = ["wipe-checklist.md"]
MUST = ["fullwipe.sh", "modemst1", "fastboot", "erase userdata", "metadata", "persist", "modemst1", "efs",
        "9008", "EDL", "Odin", "SP Flash", "QFIL", "recovery", "frp",
        "current-slot", "verifiedbootstate", "unlock", "flashing unlock"]

ok = True
def fail(m):
    global ok
    ok = False
    print("[FAIL]", m)

allref = ""
for r in REFS:
    p = os.path.join(RD, r + ".md")
    if not os.path.isfile(p) or os.path.getsize(p) < 2000:
        fail("reference missing/short: " + r)
    else:
        allref += open(p, encoding="utf-8").read()

for m in MUST:
    if m.lower() not in allref.lower():
        fail("keyword not covered: " + m)

for r in REFS:
    p = os.path.join(RD, r + ".md")
    if os.path.isfile(p) and open(p, encoding="utf-8").read().count("```") < 2:
        fail("no code block: " + r)

for s in SCRIPTS:
    if not os.path.isfile(os.path.join(HERE, s)):
        fail("missing script: " + s)
for a in ASSETS:
    if not os.path.isfile(os.path.join(ROOT, "assets", "wipe", a)):
        fail("missing asset: " + a)

print("wipe: refs=%d scripts=%d assets=%d bytes=%d" % (len(REFS), len(SCRIPTS), len(ASSETS), len(allref)))
print("PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
