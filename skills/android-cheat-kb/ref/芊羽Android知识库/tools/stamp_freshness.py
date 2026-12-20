"""Inject or refresh the version/freshness header block in every chapter.

Each chapter must carry an explicit 适用版本 block and a 时效 label so that a
reader can tell whether a statement is current or kept only for history.
"""

from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT / "专题" / "Root检测与对抗"
CHECKED = "2026-12-05"
MARKER = "<!-- freshness -->"

# Volume level defaults; individual chapters may override.
DEFAULTS = {
    "01-检测面": ("Android 10–17（API 29–37）", "现行"),
    "02-规避手法": ("Android 11–17（API 30–37）", "现行"),
    "03-系统分区": ("Android 11–17（API 30–37）", "现行"),
    "03B-平台私有分区": ("Android 11–17（API 30–37）", "现行"),
    "04-Hook系统": ("Android 12–17（API 31–37）", "现行"),
    "05-注入与进程": ("Android 12–17（API 31–37）", "现行"),
    "06-设备标识": ("Android 12–17（API 31–37）", "现行"),
    "07-Bootloader与TEE": ("Android 12–17（API 31–37）", "现行"),
    "08-强校验与篡改": ("Android 12–17（API 31–37）", "现行"),
    "09-AVB与验证启动": ("Android 11–17（API 30–37）", "现行"),
    "10-OEM与ROM差异": ("Android 11–17（API 30–37）", "现行"),
    "11-隐藏Root": ("Android 11–17（API 30–37）", "现行"),
    "12-文件系统与目录": ("Android 10–17（API 29–37）", "现行"),
}

# chapter stem -> (适用版本, 时效, 备注)
OVERRIDES = {
    "01-检测面/03-属性与Build指纹": ("Android 8–17（API 26–37）", "现行", "`ro.boot.*` 语义自 Android 10 起未变"),
    "01-检测面/04-挂载表与命名空间": ("Android 10–17（API 29–37）", "现行", "`/sbin` 挂载点仅见于 Android 9 及更早，本文按现行 `/debug_ramdisk` 描述"),
    "01-检测面/07-Play-Integrity与证明链": ("Play Integrity 现行判据；Android 13+ 强完整性规则", "现行", "SafetyNet Attestation 已弃用，不在此文范围"),
    "01-检测面/08-Hook与注入痕迹": ("Android 12–17（API 31–37）", "现行", "`ArtMethod` 布局随大版本变化，偏移需按目标版本核对"),
    "02-规避手法/01-DenyList与Zygisk隐藏": ("Magisk v24–v31.1", "现行", "MagiskHide 已于 v24（2021-12）移除，仅作历史提及"),
    "02-规避手法/02-属性与文件伪装": ("Magisk v24–v31.1", "现行", "`resetprop` 参数以当前版本 `--help` 为准"),
    "02-规避手法/04-管理器包名与入口隐藏": ("Magisk v31.1 / KernelSU v3.3.1 / APatch 11289", "现行", "旧版管理器包名清单仅作历史参考"),
    "02-规避手法/05-完整性修复与Keybox配置": ("TrickyStore 1.4.1 / PlayIntegrityFork v19", "现行", "原版 PlayIntegrityFix 已停更，仅列替代关系"),
    "02-规避手法/06-应用列表隐藏与HMA": ("Hide My Applist v3.8.3 / LSPosed v1.9.2", "现行", "旧包名 `com.tsng.hidemyapplist` 仅历史"),
    "02-规避手法/07-内核级隐藏与SUSFS": ("SUSFS 1.5.1-gki-android14-5.15 / KernelSU v3.3.1", "现行", "1.4.2 系列为旧内核分支，命令名可能不同"),
    "02-规避手法/08-Hook框架自身隐藏": ("Zygisk Next v1.5.3 / LSPosed v1.9.2", "现行", "Riru 已停更（2022），不适用"),
    "02-规避手法/09-反调试与反分析对抗": ("Frida 17.31.0", "现行", "Frida 12.x/14.x 脚本 API 有差异"),
    "04-Hook系统/04-Xposed与LSPosed架构": ("LSPosed v1.9.2 / libxposed API 现行接口", "现行", "传统 Xposed 替换 `app_process` 的方式仅历史"),
    "04-Hook系统/05-Zygisk与注入时序": ("Magisk v31.1 内置 Zygisk / Zygisk Next v1.5.3 / ReZygisk v1.0.0", "现行", "Riru 注入方式已停更"),
    "04-Hook系统/06-Frida动态插桩": ("Frida 17.31.0", "现行", "低版本 gadget 配置字段不同"),
    "04-Hook系统/03-Native层Inline与PLT-GOT": ("android-inline-hook v2.0.1 / Dobby 滚动发布", "现行", "Dobby 无版本 tag，需记录提交哈希"),
}


def block(scope: str, freshness: str, note: str) -> str:
    lines = [
        MARKER,
        "",
        f"> **适用版本**：{scope}　**时效**：{freshness}　**核对日期**：{CHECKED}",
    ]
    if note:
        lines.append(f"> **版本注记**：{note}")
    lines.append("")
    return "\n".join(lines) + "\n"


def strip_existing(text: str) -> str:
    if MARKER not in text:
        return text
    head, _, tail = text.partition(MARKER)
    # Drop the injected block up to the first blank line followed by non-quote text.
    tail = re.sub(r"^.*?(?=\n(?!>))", "", tail, count=1, flags=re.S)
    return head + tail.lstrip("\n")


def main() -> int:
    changed = 0
    for volume, (scope, freshness) in DEFAULTS.items():
        for chapter in sorted((GUIDE / volume).glob("[0-9]*.md")):
            key = f"{volume}/{chapter.stem}"
            scope_v, fresh_v, note = OVERRIDES.get(key, (scope, freshness, ""))
            text = chapter.read_text(encoding="utf-8")
            title, _, rest = text.partition("\n")
            if not title.startswith("# "):
                print(f"SKIP no title: {chapter}", file=sys.stderr)
                continue
            body = strip_existing(rest).lstrip("\n")
            chapter.write_text(f"{title}\n\n{block(scope_v, fresh_v, note)}{body}", encoding="utf-8")
            changed += 1
    print(f"updated {changed} chapters")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
