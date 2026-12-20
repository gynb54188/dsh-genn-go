# APEX 分区与模块

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：APEX 自 Android 10 引入；Mainline 模块更新依赖 APEX。

## 作用

APEX（Android Pony EXpress）是系统组件的容器格式，用于在不更新整个系统的情况下更新框架级组件（如 ART、Media、Conscrypt、DNS resolver）。

它不是传统意义上的「分区」，而是一组挂载点 + 三个存储位置。

## 内容与格式

| 路径 | 含义 |
| --- | --- |
| `/system/apex/` | 预装 APEX 包（`.apex` 文件，本质是 zip 内的 ext4 镜像） |
| `/apex/` | 已激活 APEX 的挂载点 |
| `/data/apex/active/` | 通过更新安装的 APEX |

```sh
adb shell 'ls /system/apex | head'
adb shell 'ls /apex'
adb shell 'pm list packages --apex-only | head'
adb shell 'cat /proc/self/mountinfo | grep apex | head'
```

每个 `/apex/<包名>/` 是一个 loop 挂载的镜像：

```text
/apex/com.android.runtime/   ← 挂载点
    └── javalib/、lib64/、bin/
```

## 在启动链中的位置

`init` 在挂载 `system` 后激活 APEX，再启动 `zygote`。因此 ART 的版本由 APEX 决定，而不是 `system` 分区。

```text
init → 挂载 system → 激活 /system/apex 与 /data/apex/active
     → 挂载到 /apex/<name>
     → 启动 zygote（使用 /apex/com.android.runtime 的 ART）
```

## 在验证链中的位置

APEX 有独立签名（`APK Signature Scheme v2` 变体），由 `apexd` 校验。更新安装的 APEX 必须与设备信任的密钥匹配。

`/apex` 的 loop 挂载本身不受 `vbmeta` 覆盖。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | `/system/apex/` 预装 |
| Mainline 更新 | 下载到 `/data/apex/active/` |
| `adb install`（部分模块） | 需系统权限 |

## 槽位与动态分区关系

`/system/apex` 随系统分区走；`/data/apex` 在 `userdata` 内，不分槽。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 替换 ART | 可通过改 APEX 实现，但破坏签名 |
| 隐藏 | 无关 |
| 检测 | loop 挂载属正常，不能当异常 |

**重要**：检测方不能把「存在 loop 挂载」当作 Root 迹象——APEX 本身就是 loop 挂载。这是常见的误判来源。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| APEX 签名异常 | 被替换 |
| `/data/apex/active` 有非官方包 | 侧载 APEX |
| APEX 版本高于系统版本 | 正常（Mainline 更新） |

```sh
adb shell 'ls /data/apex/active/ 2>/dev/null'
adb shell 'dumpsys apex | head -30'
```

## 查看与取证命令

```sh
adb shell 'pm list packages --apex-only --show-versioncode | head -20'
adb shell 'getprop ro.build.version.security_patch'
adb shell 'dumpsys apex | grep -A3 "Package Name"| head -20'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 更新后应用崩溃 | APEX 与框架不兼容 | 回滚 APEX（`apexd` 支持） |
| 开机卡住 | APEX 激活失败 | 进 recovery 清理 `/data/apex` |
| `dumpsys apex` 报错 | `apexd` 异常 | 重启或刷回 |

## 与补丁级别的混淆

Mainline 更新后，APEX 版本会高于系统版本对应的初始值。这会导致「补丁日期与版本不匹配」类判据误判。

判断时要区分：

| 概念 | 来源 |
| --- | --- |
| 系统分区补丁级别 | `ro.build.version.security_patch` |
| 模块更新版本 | `dumpsys apex` 中的版本号 |

两者可以不同步，属正常现象。

[APEX 格式](https://source.android.com/docs/core/ota/apex) · [Mainline](https://source.android.com/docs/core/ota/modular-system) · [下一篇：recovery](26-recovery.md)
