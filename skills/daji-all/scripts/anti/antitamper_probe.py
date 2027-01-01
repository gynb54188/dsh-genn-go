#!/usr/bin/env python3
"""antitamper_probe.py — 反作弊检测面快速探针。

对指定包名/pid 做八面观测，输出每一面的暴露状态。
只读观测，不修改目标进程。

用法：
  python3 antitamper_probe.py --pkg com.example.game
  python3 antitamper_probe.py --pid 12345
  python3 antitamper_probe.py --pkg xxx --json
"""
import argparse
import json
import os
import re
import subprocess
import sys


def sh(cmd, timeout=10):
    try:
        p = subprocess.run(["sh", "-c", cmd], capture_output=True, timeout=timeout)
        return p.returncode, (p.stdout or b"").decode("utf-8", "replace")
    except (OSError, subprocess.TimeoutExpired):
        return 127, ""


def resolve_pid(pkg):
    rc, out = sh("pidof %s" % pkg)
    out = out.strip()
    if not out:
        return None
    return out.split()[0]


def read_file(path):
    try:
        with open(path, "r", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def probe(pid):
    r = {}
    # ① 调试面
    status = read_file("/proc/%s/status" % pid)
    m = re.search(r"TracerPid:\s*(\d+)", status)
    r["debug"] = {"tracer_pid": int(m.group(1)) if m else None}
    r["debug"]["exposed"] = bool(m and int(m.group(1)) != 0)

    # ② 句柄面（Android 侧只看 fd 数量异常）
    try:
        r["handle"] = {"fd_count": len(os.listdir("/proc/%s/fd" % pid))}
    except OSError:
        r["handle"] = {"fd_count": None}
    r["handle"]["exposed"] = False  # Android 侧基本不适用

    # ③ 注入/框架面
    maps = read_file("/proc/%s/maps" % pid)
    frida_hits = [l for l in maps.splitlines() if "frida" in l.lower()]
    xposed = [l for l in maps.splitlines() if "xposed" in l.lower()]
    rc2, tmp = sh("ls /data/local/tmp 2>/dev/null | grep -iE 'frida|gadget'")
    rc3, port = sh("netstat -tln 2>/dev/null | grep 27042")
    r["inject"] = {
        "frida_maps": len(frida_hits),
        "xposed_maps": len(xposed),
        "frida_files": tmp.strip().splitlines() if tmp.strip() else [],
        "port_27042": bool(port.strip()),
    }
    r["inject"]["exposed"] = bool(frida_hits or xposed or tmp.strip() or port.strip())

    # ④ 内存面
    rwxp = [l for l in maps.splitlines() if "rwxp" in l]
    ex = [l for l in maps.splitlines() if "r-xp" in l]
    r["memory"] = {"rwxp_pages": len(rwxp), "exec_pages": len(ex)}
    r["memory"]["exposed"] = len(rwxp) > 0

    # ⑤ 调用栈面
    r["stack"] = {"note": "需 hook 才可观测", "exposed": None}

    # ⑥ 设备/环境面
    def prop(k):
        return sh("getprop %s" % k)[1].strip()
    r["device"] = {
        "ro.kernel.qemu": prop("ro.kernel.qemu"),
        "ro.hardware": prop("ro.hardware"),
        "ro.debuggable": prop("ro.debuggable"),
        "ro.build.tags": prop("ro.build.tags"),
        "su_exists": os.path.exists("/system/bin/su") or os.path.exists("/system/xbin/su"),
    }
    r["device"]["exposed"] = (
        r["device"]["ro.kernel.qemu"] == "1"
        or r["device"]["ro.hardware"] in ("goldfish", "ranchu", "vbox86")
        or r["device"]["ro.debuggable"] == "1"
        or "test-keys" in r["device"]["ro.build.tags"]
        or r["device"]["su_exists"]
    )

    # ⑦ 行为面
    r["behavior"] = {"note": "需服务端配合", "exposed": None}

    # ⑧ 云控面
    rc4, conn = sh("cat /proc/%s/net/tcp 2>/dev/null | wc -l" % pid)
    r["cloud"] = {"note": "需抓包确认上报", "tcp_lines": conn.strip(), "exposed": None}

    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pkg")
    ap.add_argument("--pid")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    pid = args.pid
    if not pid:
        if not args.pkg:
            print("ERROR 需要 --pkg 或 --pid", file=sys.stderr)
            return 2
        pid = resolve_pid(args.pkg)
        if not pid:
            print("ERROR 进程未运行: %s" % args.pkg, file=sys.stderr)
            return 2

    if not os.path.isdir("/proc/%s" % pid):
        print("ERROR pid 不存在: %s" % pid, file=sys.stderr)
        return 2

    r = probe(pid)

    if args.json:
        print(json.dumps({"pid": pid, "pkg": args.pkg, "faces": r},
                         ensure_ascii=False, indent=2))
        return 0

    print("PID %s  包名 %s" % (pid, args.pkg or "-"))
    print("=" * 56)
    labels = [("debug", "① 调试面"), ("handle", "② 句柄面"),
              ("inject", "③ 注入/框架面"), ("memory", "④ 内存面"),
              ("stack", "⑤ 调用栈面"), ("device", "⑥ 设备/环境面"),
              ("behavior", "⑦ 行为面"), ("cloud", "⑧ 云控面")]
    exposed_count = 0
    for key, label in labels:
        d = r[key]
        ex = d.get("exposed")
        if ex is True:
            exposed_count += 1
            mark = "暴露"
        elif ex is False:
            mark = "干净"
        else:
            mark = "未测"
        detail = {k: v for k, v in d.items() if k != "exposed"}
        print("%-14s %s  %s" % (label, mark, detail))

    print("=" * 56)
    print("暴露面数: %d / 6（可测项）" % exposed_count)
    if exposed_count:
        print("建议先打: %s" % "、".join(
            label for key, label in labels if r[key].get("exposed") is True))
    else:
        print("可测面全干净，仍未过检测 → 查 ⑤⑦⑧ 或抓包看上报字段")
    return 0 if exposed_count == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
