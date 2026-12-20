# system_dlkm 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`system_dlkm` 随 GKI 模块化引入，Android 12 起成为独立分区。

## 作用

`system_dlkm` 装 GKI（通用内核）模块。把内核模块从 `vendor` 分离出来，使 Google 能独立更新内核模块而不触碰厂商分区。

三个 dlkm 分区的分工：

| 分区 | 模块归属 | 维护者 |
| --- | --- | --- |
| `system_dlkm` | GKI 通用模块 | Google |
| `vendor_dlkm` | 厂商模块 | SoC 厂商 |
| `odm_dlkm` | ODM 模块 | ODM |

## 内容与格式

ext4 文件系统，挂载到 `/system_dlkm`：

```text
/system_dlkm
└── lib/modules/
    ├── <内核版本>/
    │   ├── modules.dep
    │   ├── modules.load
    │   └── *.ko
    └── ...
```

```sh
adb shell 'ls /system_dlkm/lib/modules/'
adb shell 'cat /system_dlkm/lib/modules/*/modules.load | head'
adb shell 'mount | grep system_dlkm'
```

`modules.load` 列出开机时加载的模块顺序，`modules.dep` 描述依赖。

## 在启动链中的位置

`init` 在第二阶段按 `modules.load` 加载模块。加载时机在 `system` 挂载之后、`zygote` 启动之前。

若模块缺失或依赖不满足，`init` 会记录错误但不一定阻止启动——表现为某个硬件功能不可用。

## 在验证链中的位置

`vbmeta` 用 `hashtree` 覆盖。部分机型由 `vbmeta_system` 覆盖。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 随系统更新 |
| Mainline 更新 | 部分模块可独立更新 |

## 槽位与动态分区关系

位于 `super` 内，A/B 设备为 `system_dlkm_a`／`system_dlkm_b`。

```sh
adb shell 'ls -l /dev/block/mapper/ | grep dlkm'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| KernelSU LKM | 通常放 `vendor_dlkm`，不放这里 |
| 自定义内核模块 | 需与 KMI 匹配，放错分区不会被加载 |
| 模块隐藏 | 若在此分区放非原厂模块，`lsmod` 可发现 |

```sh
adb shell 'lsmod | head -20'
adb shell 'ls /system_dlkm/lib/modules/*/ | wc -l'
```

两者数量对不上，说明有额外加载的模块（或部分模块未加载）。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `lsmod` 有磁盘上不存在的模块 | 非原厂加载 |
| `system_dlkm` 出现 overlay | 模块叠加 |
| 内核版本目录与 `uname -r` 不符 | 内核被替换但模块未同步 |

第三条是刷入第三方内核后的常见状态：`uname -r` 变了，`system_dlkm` 里仍是旧版本目录，导致部分模块加载失败。

## 查看与取证命令

```sh
adb shell 'uname -r'
adb shell 'ls /system_dlkm/lib/modules/'
adb shell 'lsmod'
adb shell 'dmesg | grep -i "module" | tail -20'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 某硬件不工作 | 模块未加载 | 检查 `modules.load` 与依赖 |
| 内核 panic | 模块 ABI 不符 | 换匹配内核 |
| 开机日志大量 module 错误 | 内核与模块版本错配 | 刷回官方组合 |

## 与 vendor_dlkm 的取舍

| 需求 | 放哪 |
| --- | --- |
| 通用功能（文件系统、网络协议） | `system_dlkm` |
| 硬件驱动（触控、摄像头） | `vendor_dlkm` |
| 板级定制 | `odm_dlkm` |

放错分区不会立即报错，但 OTA 时可能被覆盖或被依赖检查拒绝。

[AOSP GKI 模块分区](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [分区总览](https://source.android.com/docs/core/architecture/partitions) · [下一篇：vendor](11-vendor.md)
