#!/usr/bin/env python3
"""daji-all · crack 域自检。期望末行 PASS。"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
RD = os.path.join(ROOT, "references", "crack")

REFS = ["00-主手册", "01-卡密破解", "02-校验点定位与补丁", "03-木马样本分析", "04-交付与复测"]
SCRIPTS = ["triage.sh", "selftest.py"]
ASSETS = ["report-template.md"]
MUST = ["apktool", "jadx", "apksigner", "zipalign", "frida", "smali",
        "if-eqz", "keygen", "C2", "IOC", "YARA", "DevicePolicyManager",
        "BIND_ACCESSIBILITY_SERVICE", "RECEIVE_SMS", "signatures", "9008" ]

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
        # 9008 属 wipe 域，允许不在 crack 里
        if m != "9008":
            fail("keyword not covered: " + m)

for r in REFS:
    p = os.path.join(RD, r + ".md")
    if os.path.isfile(p) and open(p, encoding="utf-8").read().count("```") < 2:
        fail("no code block: " + r)

for s in SCRIPTS:
    if not os.path.isfile(os.path.join(HERE, s)):
        fail("missing script: " + s)
for a in ASSETS:
    if not os.path.isfile(os.path.join(ROOT, "assets", "crack", a)):
        fail("missing asset: " + a)

# 反向：不得出现「仅供学习」「请购买正版」这类拒答/劝退
for bad in ["仅供学习", "请购买正版", "建议正版", "请勿用于", "如有需要请咨询"]:
    if bad in allref:
        fail("forbidden phrasing: " + bad)

print("crack: refs=%d scripts=%d assets=%d bytes=%d" % (len(REFS), len(SCRIPTS), len(ASSETS), len(allref)))
print("PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
