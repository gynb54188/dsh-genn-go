#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_env.py —— 落地环境自检（在**目标机器**上跑，不要在你的工作站上跑）

对应 references/11-landing-environment.md §10。

只读 /proc 的固定几个文件，不读任何进程的 environ、不列全局进程、
不改任何配置。输出的是一张"我能做什么/不能做什么"的能力矩阵。

用法：
  python3 v_env.py            # 人读
  python3 v_env.py --json     # 机读，便于贴进报告 §1

退出码：0 正常（无论能力多少）
"""
import json
import os
import socket
import subprocess
import sys

CAPS = {
    0: "CAP_CHOWN", 1: "CAP_DAC_OVERRIDE", 2: "CAP_DAC_READ_SEARCH",
    3: "CAP_FOWNER", 4: "CAP_FSETID", 5: "CAP_KILL", 6: "CAP_SETGID",
    7: "CAP_SETUID", 8: "CAP_SETPCAP", 9: "CAP_LINUX_IMMUTABLE",
    10: "CAP_NET_BIND_SERVICE", 11: "CAP_NET_BROADCAST", 12: "CAP_NET_ADMIN",
    13: "CAP_NET_RAW", 14: "CAP_IPC_LOCK", 15: "CAP_IPC_OWNER",
    16: "CAP_SYS_MODULE", 17: "CAP_SYS_RAWIO", 18: "CAP_SYS_CHROOT",
    19: "CAP_SYS_PTRACE", 20: "CAP_SYS_PACCT", 21: "CAP_SYS_ADMIN",
    22: "CAP_SYS_BOOT", 23: "CAP_SYS_NICE", 24: "CAP_SYS_RESOURCE",
    25: "CAP_SYS_TIME", 26: "CAP_SYS_TTY_CONFIG", 27: "CAP_MKNOD",
    28: "CAP_LEASE", 29: "CAP_AUDIT_WRITE", 30: "CAP_AUDIT_CONTROL",
    31: "CAP_SETFCAP", 32: "CAP_MAC_OVERRIDE", 33: "CAP_MAC_ADMIN",
    34: "CAP_SYSLOG", 35: "CAP_WAKE_ALARM", 36: "CAP_BLOCK_SUSPEND",
    37: "CAP_AUDIT_READ", 38: "CAP_PERFMON", 39: "CAP_BPF", 40: "CAP_CHECKPOINT_RESTORE",
}


def read_status():
    out = {}
    try:
        with open("/proc/self/status", "r") as f:
            for line in f:
                if line.startswith(("CapEff", "CapPrm", "CapBnd", "CapInh",
                                    "NoNewPrivs", "Seccomp", "Seccomp_filters")):
                    k, v = line.split(":", 1)
                    out[k.strip()] = v.strip()
    except OSError as e:
        out["error"] = repr(e)
    return out


def decode_caps(hexstr: str):
    try:
        v = int(hexstr, 16)
    except ValueError:
        return []
    return [CAPS.get(i, "bit%d" % i) for i in range(64) if v >> i & 1]


def probe_net_raw():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_RAW, socket.IPPROTO_ICMP)
        s.close()
        return True, ""
    except PermissionError as e:
        return False, "EPERM（无 CAP_NET_RAW）"
    except OSError as e:
        return False, repr(e)


def probe_bind_low():
    try:
        s = socket.socket()
        s.bind(("127.0.0.1", 80))
        s.close()
        return True, ""
    except PermissionError:
        return False, "EPERM（无 CAP_NET_BIND_SERVICE 或非 root）"
    except OSError as e:
        return False, repr(e)


def probe_ptrace():
    """用 fork 子进程做 attach（不依赖 capability，yama scope<=1 时可用）。"""
    code = r'''
import ctypes, os, sys
libc = ctypes.CDLL("libc.so.6", use_errno=True)
pid = os.fork()
if pid == 0:
    os._exit(0)
try:
    r = libc.ptrace(16, pid, None, None)   # PTRACE_ATTACH = 16
    print("ok" if r == 0 else "err:%d" % ctypes.get_errno())
finally:
    try: os.waitpid(pid, 0)
    except Exception: pass
'''
    try:
        p = subprocess.run([sys.executable, "-c", code], capture_output=True, timeout=10)
        s = p.stdout.decode().strip()
        return s.startswith("ok"), s or p.stderr.decode()[:80]
    except Exception as e:                       # noqa: BLE001
        return False, repr(e)


def probe_container():
    markers = {
        "dockerenv": os.path.exists("/.dockerenv"),
        "containerenv": os.path.exists("/run/.containerenv"),
        "docker_sock": os.path.exists("/var/run/docker.sock"),
    }
    try:
        with open("/proc/self/cgroup") as f:
            cg = f.read().strip().replace("\n", "|")
    except OSError:
        cg = "?"
    writable = os.access("/sys/fs/cgroup", os.W_OK)
    overlay = False
    try:
        with open("/proc/self/mountinfo") as f:
            overlay = "overlay" in f.read()
    except OSError:
        pass
    return dict(markers, cgroup=cg[:120], cgroup_writable=writable, overlay_mount=overlay)


def main(argv):
    st = read_status()
    eff = decode_caps(st.get("CapEff", "0"))
    bnd = decode_caps(st.get("CapBnd", "0"))
    net_raw, net_raw_err = probe_net_raw()
    bind80, bind_err = probe_bind_low()
    ptrace_ok, ptrace_note = probe_ptrace()
    cont = probe_container()

    report = {
        "uid": os.getuid(),
        "kernel": os.uname().release,
        "status": st,
        "cap_eff": eff,
        "cap_bnd": bnd,
        "net_raw_socket": net_raw,
        "net_raw_note": net_raw_err,
        "bind_low_port": bind80,
        "bind_note": bind_err,
        "ptrace_child": ptrace_ok,
        "ptrace_note": ptrace_note,
        "container": cont,
    }

    if "--json" in argv:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0

    print("=" * 68)
    print("落地环境自检")
    print("=" * 68)
    print("uid            : %d" % report["uid"])
    print("kernel         : %s" % report["kernel"])
    for k in ("CapEff", "CapPrm", "CapBnd", "CapInh", "NoNewPrivs", "Seccomp"):
        if k in st:
            print("%-14s : %s" % (k, st[k]))
    print("CapEff 解码    : %s" % (", ".join(eff) or "[]（全部剥离）"))
    print("CapBnd 解码    : %s" % (", ".join(bnd) or "[]（边界集为空，无法 execve 回提权）"))
    print()
    print("能力判据（8 项）")
    print("  %-26s %-8s %s" % ("判据", "结果", "说明"))
    print("  " + "-" * 62)
    print("  %-26s %-8s %s" % ("/proc/1/cgroup", cont["cgroup"][:28], "被隐藏时无法区分 docker/k8s"))
    print("  %-26s %-8s %s" % ("/.dockerenv", cont["dockerenv"], "docker 经典标志（可被删）"))
    print("  %-26s %-8s %s" % ("/run/.containerenv", cont["containerenv"], "podman 标志"))
    print("  %-26s %-8s %s" % ("/var/run/docker.sock", cont["docker_sock"], "存在则可试 docker API"))
    print("  %-26s %-8s %s" % ("/sys/fs/cgroup 可写", cont["cgroup_writable"], "cgroup v2 一般只读"))
    print("  %-26s %-8s %s" % ("overlay 挂载", cont["overlay_mount"], "容器根文件系统特征"))
    print("  %-26s %-8s %s" % ("raw socket", report["net_raw_socket"], report["net_raw_note"]))
    print("  %-26s %-8s %s" % ("bind <1024", report["bind_low_port"], report["bind_note"]))
    print()
    print("实验可行性")
    print("  抓包/SYN 扫描 : %s（需要 CAP_NET_RAW）" % ("可做" if net_raw else "不可做"))
    print("  ptrace 注入   : %s（%s）" % ("可做" if ptrace_ok else "不可做", ptrace_note))
    print("  LD_PRELOAD    : 可做（不需要特权，只要进程能设环境变量）")
    print("  监听 80/443   : %s" % ("可做" if bind80 else "不可做，改用高端口"))
    print()
    print("★ 判读要点：CapEff 与 CapBnd 同时为 0 才是真的封死；")
    print("  CapEff=0 但 CapBnd 非 0 时，带 file capabilities 的二进制仍可能提权回来。")
    print("★ ptrace 与 capability 不是同一件事：父进程 attach 自己的子进程，")
    print("  在 yama ptrace_scope<=1 时不需要任何 capability。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
