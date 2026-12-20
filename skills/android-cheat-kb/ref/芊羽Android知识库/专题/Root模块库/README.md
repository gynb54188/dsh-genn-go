# Root 模块库

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：本表版本全部来自 `modules.lock.json`，由 `tools/fetch_module_meta.py` 实测写入，不手工填写。

共 106 个条目，其中 90 个已解析到最新 tag，16 个为源码型仓库（无 release 无 tag），标 `待核实`。

## 用法

1. 按分组找候选模块，先看「冲突」与「时效」两列。
2. 同一功能位只选一个现行实现，其余见 [淘汰清单](#legacy)。
3. 版本以 lock 为准；升级前重新跑一次 `python tools/fetch_module_meta.py`。

```sh
python tools/fetch_module_meta.py          # 刷新版本
python tools/fetch_module_meta.py --check  # 校验本文与 lock 一致
```

## 分组

| 组 | 主题 | 条目数 | 说明 |
| --- | --- | --- | --- |
| A | 证明与完整性 | 27 | 证明链、keybox、Play Integrity 修复、设备信任评估 |
| B | 隐藏与反检测 | 26 | Zygisk 系注入隐藏、应用列表隐藏、内核级隐藏、检测工具 |
| C | 注入与 Hook 框架 | 17 | Xposed 系框架、Zygisk 实现、Hook 库与模块 |
| D | Root 管理器 | 10 | Magisk 系、KernelSU 系、APatch 系与管理器前端 |
| E | 工具与诊断 | 16 | 刷写、解包、属性编辑、设备信息 |
| F | 内核与系统 | 10 | 内核补丁配套、系统增强、网络与代理模块 |

## A · 证明与完整性

证明链、keybox、Play Integrity 修复、设备信任评估

| 模块 | 仓库 | 最新版本 | 状态 |
| --- | --- | --- | --- |
| AOSPGenKeyBox | `xprateek/AOSPGenKeyBox` | aosp-keybox-20261205-070410 | 现行 |
| BoxAttestation | `secp192k1/BoxAttestation` | 0.0.1 - BETA | 现行 |
| device_trust | `MuhammedErdemKazanci/device_trust` | v3.1.0 | 现行 |
| DeviceIntelligence | `iamjosephmj/DeviceIntelligence` | v3.0.1 | 现行 |
| DISintegrity | `user1342/DISintegrity` | 待核实 | 源码型 |
| docker-keybox (anmolnagpal) | `anmolnagpal/docker-keybox` | 待核实 | 源码型 |
| docker-keybox (schmas) | `schmas/docker-keybox` | v2.85.03 | 现行 |
| Integrity-Box | `MeowDump/Integrity-Box` | v51 | 现行 |
| keybox-tools | `purainity/keybox-tools` | 待核实 | 源码型 |
| KeyboxChecker | `daboynb/KeyboxChecker` | 待核实 | 源码型 |
| KeyBoxer | `shall0e/KeyBoxer` | 待核实 | 源码型 |
| keyboxhub-web | `hzzmonetvn/keyboxhub-web` | 待核实 | 源码型 |
| KeyDive | `hyugogirubato/KeyDive` | v3.0.6 | 现行 |
| Play-Integrity-Fix (chiteroman 镜像) | `g7755726/Play-Integrity-Fix-by-chiteroman` | v19.1 | 现行 |
| Play-Integrity-Fixer | `codewithvignesh-dev/Play-Integrity-Fixer` | v.1.5.1 | 现行 |
| playcurlNEXT | `daboynb/playcurlNEXT` | v1.19 | 现行 |
| playIntegrityFixDetector | `IR0NBYTE/playIntegrityFixDetector` | v3.3 | 现行 |
| PlayIntegrityFork | `osm0sis/PlayIntegrityFork` | v19 | 现行 |
| PlayIntegrityNEXT | `daboynb/PlayIntegrityNEXT` | playcurl | 现行 |
| RemoteKeyAttestation | `vocolboy/RemoteKeyAttestation` | 待核实 | 源码型 |
| rkp-mini | `etnperlong/rkp-mini` | v0.4.0 | 现行 |
| rkp-toolkit | `kanseijo/rkp-toolkit` | v1.1.0 | 现行 |
| RUNIC | `user1342/RUNIC` | 待核实 | 源码型 |
| safetynet-fix | `kdrag0n/safetynet-fix` | v2.4.0 | 现行 |
| TeeForge-CD | `mcxiaochenn/TeeForge-CD` | v0.8.2 | 现行 |
| Tricky Addon Target List | `KOWX712/Tricky-Addon-Update-Target-List` | v4.4 | 现行 |
| TrickyStore | `5ec1cff/TrickyStore` | 1.4.1 | 现行 |

## B · 隐藏与反检测

Zygisk 系注入隐藏、应用列表隐藏、内核级隐藏、检测工具

| 模块 | 仓库 | 最新版本 | 状态 |
| --- | --- | --- | --- |
| android-rasp | `securevale/android-rasp` | 0.7.1 | 现行 |
| detection | `rushiranpise/detection` | 待核实 | 源码型 |
| device_faker | `Seyud/device_faker` | v1.7.0 | 现行 |
| DeviceWarLock | `imxiaoc996/DeviceWarLock` | V1.2 | 现行 |
| Duck-Detector-Refactoring | `eltavine/Duck-Detector-Refactoring` | nightly-2026-12-04-efe4afe0 | 现行 |
| FOSS-Root-Checker | `Chill-Astro/FOSS-Root-Checker` | v37.24.4.2 | 现行 |
| Free-RASP-Android | `talsec/Free-RASP-Android` | v20.0.1 | 现行 |
| GKI_KernelSU_SUSFS | `WildKernels/GKI_KernelSU_SUSFS` | r23 | 现行 |
| Hide My Applist | `Dr-TSNG/Hide-My-Applist` | v3.8.3 | 现行 |
| lianxue-OneClick-Hide-Pro | `HUIJUI-NEXT/lianxue-OneClick-Hide-Pro` | v2.1-fix | 现行 |
| MobShield-Android | `nandee-ai/MobShield-Android` | v1.0.10 | 现行 |
| Native-Anti-Tamper | `m1r3x/Native-Anti-Tamper` | 待核实 | 源码型 |
| NeoZygisk | `JingMatrix/NeoZygisk` | v2.4 | 现行 |
| ReSuSFS | `ahmed-alnassif/ReSuSFS` | v26.10.23 | 现行 |
| ReZygisk | `PerformanC/ReZygisk` | v1.0.0 | 现行 |
| RootShield | `ImKKingshuk/RootShield` | 待核实 | 源码型 |
| SecurityRiskAndroid | `radito/SecurityRiskAndroid` | v.0.1.1 | 现行 |
| SUSFS | `simonpunk/susfs4ksu`（GitLab） | 1.5.1-gki-android14-5.15 | 现行 |
| susfs4ksu-module | `sidex15/susfs4ksu-module` | v1.5.2+_R28 | 现行 |
| vpnhide | `okhsunrog/vpnhide` | v1.3.1 | 现行 |
| YukiZygisk | `Rouyashiki/YukiZygisk` | ci-47242059708 | 现行 |
| zeromount | `Enginex0/zeromount` | v2.0.216-dev | 现行 |
| ZNNext | `Rouyashiki/ZNNext` | v2.22.4 | 现行 |
| Zygisk Next | `Dr-TSNG/ZygiskNext` | v1.5.3 | 现行 |
| zygisk-detach | `j-hc/zygisk-detach` | v1.24.0 | 现行 |
| zygisk-detach-app | `j-hc/zygisk-detach-app` | v1.4 | 现行 |

## C · 注入与 Hook 框架

Xposed 系框架、Zygisk 实现、Hook 库与模块

| 模块 | 仓库 | 最新版本 | 状态 |
| --- | --- | --- | --- |
| ApkSignatureKillerX | `Krainium/ApkSignatureKillerX` | 待核实 | 源码型 |
| ChromeXt | `JingMatrix/ChromeXt` | v3.9.1 | 现行 |
| CorePatch | `LSPosed/CorePatch` | N-1.0 | 现行 |
| EdXposed | `ElderDrivers/EdXposed` | v0.5.2.2 | 现行 |
| epic | `tiann/epic` | 0.11.2 | 现行 |
| hooker | `CreditTone/hooker` | 待核实 | 源码型 |
| HookEuicc | `Unicorn369/HookEuicc` | v1.0.0 | 现行 |
| libxposed API | `libxposed/api` | 102.0.0 | 现行 |
| LSPatch | `JingMatrix/LSPatch` | v1.2 | 现行 |
| LSPosed | `LSPosed/LSPosed` | v1.9.2 | 现行 |
| Sui | `XiaoTong6666/Sui` | nightly | 现行 |
| Vector | `JingMatrix/Vector` | v2.2 | 现行 |
| xp_module | `grbnb/xp_module` | 待核实 | 源码型 |
| Xposed-Disable-FLAG_SECURE | `VarunS2002/Xposed-Disable-FLAG_SECURE` | 2.0.0 | 现行 |
| XposedFakeLocation | `noobexon1/XposedFakeLocation` | v0.6.0 | 现行 |
| Zygisk-Il2CppDumper | `Perfare/Zygisk-Il2CppDumper` | 待核实 | 源码型 |
| zygisk-imgui-modmenu | `AKNoryx28/zygisk-imgui-modmenu` | 待核实 | 源码型 |

## D · Root 管理器

Magisk 系、KernelSU 系、APatch 系与管理器前端

| 模块 | 仓库 | 最新版本 | 状态 |
| --- | --- | --- | --- |
| APatch | `bmax121/APatch` | 11289 | 现行 |
| BakaSU | `Baka-SU/BakaSU` | v4.2.0-rc3 | 现行 |
| KernelPatch | `bmax121/KernelPatch` | 0.13.9 | 现行 |
| KernelSU | `tiann/KernelSU` | v3.3.1 | 现行 |
| KernelSU Next | `KernelSU-Next/KernelSU-Next` | v3.4.2 | 现行 |
| Magisk | `topjohnwu/Magisk` | v31.1 | 现行 |
| Magisk Alpha | `vvb2060/Magisk` | 31100 | 现行 |
| MMRL | `MMRLApp/MMRL` | v34296 | 现行 |
| MRepo | `MRepoApp/MRepo` | v2.5.0 | 现行 |
| YukiSU | `Rouyashiki/YukiSU` | v1.9.0 | 现行 |

## E · 工具与诊断

刷写、解包、属性编辑、设备信息

| 模块 | 仓库 | 最新版本 | 状态 |
| --- | --- | --- | --- |
| AndroidIDeditorV2 | `sdex/AndroidIDeditorV2` | 2.9.28 | 现行 |
| aShellYou | `DP-Hridayan/aShellYou` | v8.1.1 | 现行 |
| bindhosts | `bindhosts/bindhosts` | v2.1.5 | 现行 |
| DirtyFrag | `mitschud/DirtyFrag` | v1.18 | 现行 |
| Droidspaces-OSS | `ravindu644/Droidspaces-OSS` | v7.2.0 | 现行 |
| IAmNotADeveloper | `xfqwdsj/IAmNotADeveloper` | 1.7.0 | 现行 |
| JerryManager | `WajahatNaeem056/JerryManager` | 4.8 | 现行 |
| Kaorios-Toolbox | `hzzmonetvn/Kaorios-Toolbox` | v2.0.6.2 | 现行 |
| MagiskHidePropsConf | `Magisk-Modules-Repo/MagiskHidePropsConf` | v6.1.2 | 现行 |
| Orion-Store | `RookieEnough/Orion-Store` | 3.5.4 | 现行 |
| oslokrok | `Ascen1ty/oslokrok` | v1.1.0 | 现行 |
| PixelFlasher | `badabing2005/PixelFlasher` | v11.0.0.0 | 现行 |
| root-my-s24 | `NanoTurtle1145/root-my-s24` | v3.7.2 | 现行 |
| RootToolbox | `p90rushb666/RootToolbox` | v2.4.1 | 现行 |
| TCQT | `callng/TCQT` | v4.0.2 | 现行 |
| VD-Infos | `VD171/VD-Infos` | v2.25 | 现行 |

## F · 内核与系统

内核补丁配套、系统增强、网络与代理模块

| 模块 | 仓库 | 最新版本 | 状态 |
| --- | --- | --- | --- |
| AdGuardHomeForRoot | `twoone-3/AdGuardHomeForRoot` | 20261201 | 现行 |
| box4magisk | `CHIZI-0618/box4magisk` | v5.1 | 现行 |
| box_for_magisk | `taamarin/box_for_magisk` | v1.10.2 | 现行 |
| customiuizer | `MonwF/customiuizer` | v26.10.31 | 现行 |
| HyperCeiler | `ReChronoRain/HyperCeiler` | 2.11.170 | 现行 |
| KnoxPatch | `salvogiangri/KnoxPatch` | v0.8.3 | 现行 |
| NetProxy-Magisk | `Fanju6/NetProxy-Magisk` | v8.7.4 | 现行 |
| Surfing | `GitMetaio/Surfing` | v7.9.0 | 现行 |
| Thanox | `Tornaco/Thanox` | v9.6 | 现行 |
| wifi-bonding | `Magisk-Modules-Repo/wifi-bonding` | 18 | 现行 |

## 深挖

关键模块的四段式拆解（能力 / 配置 / 验证 / 边界）见 [深挖索引](深挖/README.md)。

| 篇 | 模块 | 核心问题 |
| --- | --- | --- |
| [01](深挖/01-TrickyStore.md) | TrickyStore | 修证明链，不隐藏 Root |
| [02](深挖/02-TEE远程证明链路.md) | TEE RS | 证明链六段，模块只能影响第一段 |
| [03](深挖/03-Keybox工具链.md) | Keybox 工具 | 生成／提取／校验／分发 |
| [04](深挖/04-Zygisk-Next.md) | Zygisk Next | 注入与自身隐藏 |
| [05](深挖/05-PlayIntegrityFork.md) | PlayIntegrityFork | 指纹一致性 |
| [06](深挖/06-Hide-My-Applist.md) | HMA | 包列表拦截与盲区 |
| [07](深挖/07-SUSFS.md) | SUSFS | 内核级五维隐藏 |
| [08](深挖/08-Magisk.md) | Magisk | Systemless 与 DenyList |
| [09](深挖/09-KernelSU与KernelSU-Next.md) | KernelSU 系 | 内核态授权 |
| [10](深挖/10-LSPosed与libxposed.md) | LSPosed | 作用域与两套 API |
| [11](深挖/11-APatch与KernelPatch.md) | APatch | 运行时内核补丁 |
| [12](深挖/12-检测类工具.md) | 检测工具 | 现成基线与判据清单 |

<a id="legacy"></a>

## 淘汰清单
同一功能位只保留一个现行实现。以下项目仅作历史参考，不推荐新部署。

| 已淘汰 | 淘汰时间 | 现行替代 |
| --- | --- | --- |
| MagiskHide | Magisk 24（2021-12） | DenyList |
| Riru | 2022 停更 | Zygisk（内置／Zygisk Next／ReZygisk） |
| SafetyNet Attestation | 2024 起弃用 | Play Integrity |
| 传统 Xposed 替换 `app_process` | 随 Zygisk 普及 | Zygisk 注入 + LSPosed |
| SuperSU／KingRoot | 2017 前后 | Magisk／KernelSU／APatch |
| 原版 PlayIntegrityFix | 停更 | PlayIntegrityFork |
| `/sbin` 挂载点 | Android 10 分区只读 | `/debug_ramdisk` |

## 冲突提示

| 组合 | 结果 |
| --- | --- |
| 内置 Zygisk + Zygisk Next + ReZygisk | Zygote 崩溃，只留一个 |
| Shamiko 类 + Enforce DenyList 开启 | 两套机制互相覆盖 |
| 多个 keybox 模块同时启用 | 证书链冲突 |
| HMA + 目标应用在 DenyList | HMA 静默失效 |

## 说明

本库只登记「有公开仓库且能取到版本」的项目。闭源模块与无法核验版本的项目不进入主表，避免出现无法验证的版本号。

[返回专题](../Root检测与对抗/README.md) · [来源与维护](../../01-来源与维护.md)
