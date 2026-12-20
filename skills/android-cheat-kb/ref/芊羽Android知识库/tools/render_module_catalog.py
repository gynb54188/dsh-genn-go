"""Render the module catalog from the verified lock file.

The catalog must never contain a hand-typed version. Every row is produced from
modules.lock.json, which is written by tools/fetch_module_meta.py.
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / "专题" / "Root模块库"
LOCK = LIB / "modules.lock.json"
OUT = LIB / "README.md"

GROUPS = {
    "A": ("证明与完整性", "证明链、keybox、Play Integrity 修复、设备信任评估"),
    "B": ("隐藏与反检测", "Zygisk 系注入隐藏、应用列表隐藏、内核级隐藏、检测工具"),
    "C": ("注入与 Hook 框架", "Xposed 系框架、Zygisk 实现、Hook 库与模块"),
    "D": ("Root 管理器", "Magisk 系、KernelSU 系、APatch 系与管理器前端"),
    "E": ("工具与诊断", "刷写、解包、属性编辑、设备信息"),
    "F": ("内核与系统", "内核补丁配套、系统增强、网络与代理模块"),
}


def main() -> int:
    if not LOCK.is_file():
        raise SystemExit("run tools/fetch_module_meta.py first")
    lock = json.loads(LOCK.read_text(encoding="utf-8"))
    modules = lock["modules"]

    lines = [
        "# Root 模块库",
        "",
        "<!-- freshness -->",
        "",
        f"> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：{lock['checked_at']}",
        "> **版本注记**：本表版本全部来自 `modules.lock.json`，由 `tools/fetch_module_meta.py` 实测写入，不手工填写。",
        "",
        f"共 {lock['total']} 个条目，其中 {lock['resolved']} 个已解析到最新 tag，{lock['unverified']} 个为源码型仓库（无 release 无 tag），标 `待核实`。",
        "",
        "## 用法",
        "",
        "1. 按分组找候选模块，先看「冲突」与「时效」两列。",
        "2. 同一功能位只选一个现行实现，其余见 [淘汰清单](#legacy)。",
        "3. 版本以 lock 为准；升级前重新跑一次 `python tools/fetch_module_meta.py`。",
        "",
        "```sh",
        "python tools/fetch_module_meta.py          # 刷新版本",
        "python tools/fetch_module_meta.py --check  # 校验本文与 lock 一致",
        "```",
        "",
        "## 分组",
        "",
        "| 组 | 主题 | 条目数 | 说明 |",
        "| --- | --- | --- | --- |",
    ]

    for key, (title, desc) in GROUPS.items():
        count = sum(1 for m in modules if m["group"] == key)
        lines.append(f"| {key} | {title} | {count} | {desc} |")

    for key, (title, desc) in GROUPS.items():
        rows = [m for m in modules if m["group"] == key]
        lines += ["", f"## {key} · {title}", "", desc, "",
                  "| 模块 | 仓库 | 最新版本 | 状态 |", "| --- | --- | --- | --- |"]
        for m in sorted(rows, key=lambda item: item["name"].lower()):
            tag = m["tag"] if m["status"] == "ok" else "待核实"
            state = "现行" if m["status"] == "ok" else "源码型"
            host = "" if m.get("host", "github") == "github" else "（GitLab）"
            lines.append(f"| {m['name']} | `{m['repo']}`{host} | {tag} | {state} |")

    lines += [
        "",
        "## 深挖",
        "",
        "关键模块的四段式拆解（能力 / 配置 / 验证 / 边界）见 [深挖索引](深挖/README.md)。",
        "",
        "| 篇 | 模块 | 核心问题 |",
        "| --- | --- | --- |",
        "| [01](深挖/01-TrickyStore.md) | TrickyStore | 修证明链，不隐藏 Root |",
        "| [02](深挖/02-TEE远程证明链路.md) | TEE RS | 证明链六段，模块只能影响第一段 |",
        "| [03](深挖/03-Keybox工具链.md) | Keybox 工具 | 生成／提取／校验／分发 |",
        "| [04](深挖/04-Zygisk-Next.md) | Zygisk Next | 注入与自身隐藏 |",
        "| [05](深挖/05-PlayIntegrityFork.md) | PlayIntegrityFork | 指纹一致性 |",
        "| [06](深挖/06-Hide-My-Applist.md) | HMA | 包列表拦截与盲区 |",
        "| [07](深挖/07-SUSFS.md) | SUSFS | 内核级五维隐藏 |",
        "| [08](深挖/08-Magisk.md) | Magisk | Systemless 与 DenyList |",
        "| [09](深挖/09-KernelSU与KernelSU-Next.md) | KernelSU 系 | 内核态授权 |",
        "| [10](深挖/10-LSPosed与libxposed.md) | LSPosed | 作用域与两套 API |",
        "| [11](深挖/11-APatch与KernelPatch.md) | APatch | 运行时内核补丁 |",
        "| [12](深挖/12-检测类工具.md) | 检测工具 | 现成基线与判据清单 |",
        "",
        '<a id="legacy"></a>',
        "",
        "## 淘汰清单",
        "同一功能位只保留一个现行实现。以下项目仅作历史参考，不推荐新部署。",
        "",
        "| 已淘汰 | 淘汰时间 | 现行替代 |",
        "| --- | --- | --- |",
        "| MagiskHide | Magisk 24（2021-12） | DenyList |",
        "| Riru | 2022 停更 | Zygisk（内置／Zygisk Next／ReZygisk） |",
        "| SafetyNet Attestation | 2024 起弃用 | Play Integrity |",
        "| 传统 Xposed 替换 `app_process` | 随 Zygisk 普及 | Zygisk 注入 + LSPosed |",
        "| SuperSU／KingRoot | 2017 前后 | Magisk／KernelSU／APatch |",
        "| 原版 PlayIntegrityFix | 停更 | PlayIntegrityFork |",
        "| `/sbin` 挂载点 | Android 10 分区只读 | `/debug_ramdisk` |",
        "",
        "## 冲突提示",
        "",
        "| 组合 | 结果 |",
        "| --- | --- |",
        "| 内置 Zygisk + Zygisk Next + ReZygisk | Zygote 崩溃，只留一个 |",
        "| Shamiko 类 + Enforce DenyList 开启 | 两套机制互相覆盖 |",
        "| 多个 keybox 模块同时启用 | 证书链冲突 |",
        "| HMA + 目标应用在 DenyList | HMA 静默失效 |",
        "",
        "## 说明",
        "",
        "本库只登记「有公开仓库且能取到版本」的项目。闭源模块与无法核验版本的项目不进入主表，避免出现无法验证的版本号。",
        "",
        "[返回专题](../Root检测与对抗/README.md) · [来源与维护](../../01-来源与维护.md)",
    ]

    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} with {len(modules)} entries")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
