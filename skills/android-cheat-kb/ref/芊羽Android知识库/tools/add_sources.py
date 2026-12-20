"""Append an authoritative source line to chapters that lack one.

Keeps the rule "every chapter carries a first-party source" without hand-editing
44 files. The mapping is per volume; specific files may override.
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT / "专题" / "Root检测与对抗"

VOLUME_SOURCES = {
    "03B-平台私有分区": (
        "[AOSP 分区总览](https://source.android.com/docs/core/architecture/partitions)",
        "[AOSP bootloader](https://source.android.com/docs/core/architecture/bootloader)",
    ),
    "05-注入与进程": (
        "[AOSP init 与 Zygote](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md)",
        "[Linux ptrace(2)](https://man7.org/linux/man-pages/man2/ptrace.2.html)",
    ),
    "06-设备标识": (
        "[Android 标识符选型](https://developer.android.com/identity/user-data-ids)",
        "[Build 类](https://developer.android.com/reference/android/os/Build)",
    ),
    "07-Bootloader与TEE": (
        "[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot)",
        "[Android 密钥证明](https://developer.android.com/privacy-and-security/security-key-attestation)",
    ),
    "08-强校验与篡改": (
        "[Play Integrity 判据](https://developer.android.com/google/play/integrity/verdicts)",
        "[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot)",
    ),
    "10-OEM与ROM差异": (
        "[AOSP 分区总览](https://source.android.com/docs/core/architecture/partitions)",
        "[AOSP 动态分区](https://source.android.com/docs/core/ota/dynamic_partitions)",
    ),
    "11-隐藏Root": (
        "[Magisk 技术细节](https://topjohnwu.github.io/Magisk/details.html)",
        "[AOSP SELinux](https://source.android.com/docs/security/features/selinux)",
    ),
}

OVERRIDES = {
    "10-OEM与ROM差异/15-三星.md": (
        "[三星开发者文档](https://developer.samsung.com/)",
        "[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot)",
    ),
    "11-隐藏Root/02-隐藏包名.md": (
        "[Magisk 技术细节](https://topjohnwu.github.io/Magisk/details.html)",
        "[Android 包可见性](https://developer.android.com/training/package-visibility)",
    ),
    "11-隐藏Root/07-隐藏应用列表.md": (
        "[Android 包可见性](https://developer.android.com/training/package-visibility)",
        "[Hide My Applist](https://github.com/Dr-TSNG/Hide-My-Applist)",
    ),
    "11-隐藏Root/09-隐藏内核模块.md": (
        "[SUSFS 内核补丁](https://gitlab.com/simonpunk/susfs4ksu)",
        "[KernelSU 文档](https://kernelsu.org/zh_CN/guide/what-is-kernelsu.html)",
    ),
}


def main() -> int:
    changed = 0
    for path in sorted(GUIDE.rglob("[0-9]*.md")):
        text = path.read_text(encoding="utf-8")
        if "https://" in text:
            continue
        volume = path.parent.name
        key = f"{volume}/{path.name}"
        sources = OVERRIDES.get(key) or VOLUME_SOURCES.get(volume)
        if not sources:
            print(f"SKIP no mapping: {key}")
            continue
        line = f"\n{sources[0]} · {sources[1]}\n"
        path.write_text(text.rstrip("\n") + "\n" + line, encoding="utf-8")
        changed += 1
    print(f"added sources to {changed} chapters")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
