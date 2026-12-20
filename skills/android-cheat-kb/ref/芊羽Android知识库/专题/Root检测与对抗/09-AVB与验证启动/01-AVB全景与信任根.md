# AVB 全景与信任根

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：AVB 2.0 规范随 AOSP `external/avb` 维护。

## 作用

Android Verified Boot 2.0 回答一个问题：**正在启动的这套代码，是不是厂商签发的原版？**

它把「信任」从「代码在哪」变成「代码的哈希有没有被可信密钥签过」。这样即使分区可写、镜像可换，bootloader 仍能判断真伪。

## 内容与格式

信任链：

```text
芯片熔丝中的根公钥（OEM 烧写，不可改）
    ↓ 验证
bootloader（XBL/ABL 或 preloader/lk）
    ↓ 验证
vbmeta（含公钥与描述符，自身被签名）
    ↓ 验证
各分区（hash 或 hashtree 描述符）
    ↓
内核 → 系统
```

四层各自的「信任来源」：

| 层 | 信任来源 | 可否修改 |
| --- | --- | --- |
| 熔丝根公钥 | 芯片制造时烧写 | 不可 |
| bootloader | 被根公钥签名 | 刷写可改，但需匹配根 |
| `vbmeta` | 被 bootloader 内置公钥验证 | 可改，但会校验失败 |
| 分区内容 | 被 `vbmeta` 描述符覆盖 | 可改，但会校验失败 |

## 在启动链中的位置

校验发生在内核加载之前。bootloader 完成校验后才决定：

| 结果 | 行为 |
| --- | --- |
| 全部通过 + 已锁 | 正常启动，`green` |
| 全部通过 + 自定义密钥 | 正常启动，`yellow` |
| 校验失败 + 已解锁 | 提示后启动或拒绝，`orange` |
| 校验失败 + 已锁 | 拒绝启动 |

## 在验证链中的位置

它就是验证链本体。下游的 Play Integrity、KeyMint 证明都以此为基础：

```text
AVB 结果 → androidboot.verifiedbootstate
         → ro.boot.verifiedbootstate
         → KeyMint 证明中的 RootOfTrust.verifiedBootState
         → Play Integrity 的 MEETS_DEVICE_INTEGRITY
```

这条链解释了为什么「解锁 bootloader」会同时影响本地检测与远程判据。

## 谁写入、谁更新

| 对象 | 写入方 |
| --- | --- |
| 熔丝 | 芯片厂／OEM |
| bootloader | OEM 固件包 |
| `vbmeta` | OEM 构建系统（`avbtool`） |
| 分区镜像 | OEM 构建系统 |

## 槽位与动态分区关系

A/B 设备每个槽位有独立的 `vbmeta` 与分区，校验按当前槽进行。

## 与 Root 的关系

| Root 方案 | 是否破坏 AVB | 状态 |
| --- | --- | --- |
| Magisk 修补 `boot`／`init_boot` | 是 | `orange`（因解锁 + 哈希不符） |
| KernelSU LKM | 是（改 `vendor_boot`／`vendor_dlkm`） | `orange` |
| Systemless 模块 | 否（只改挂载视图） | 仍 `orange`（因解锁） |
| 关闭 verity 后改分区 | 是 | `orange` + `disabled` |

**关键认识**：只要 bootloader 解锁，`flash.locked=0` 就已经暴露，与是否改分区无关。想回到 `green`，必须重新上锁且所有分区为官方原版——这与 Root 互斥。

## 检测信号

| 判据 | 命令 | 权重 |
| --- | --- | --- |
| `ro.boot.flash.locked` | `getprop` | 高 |
| `ro.boot.verifiedbootstate` | `getprop` | 高 |
| `ro.boot.veritymode` | `getprop` | 高 |
| `ro.boot.vbmeta.digest` | `getprop` | 中 |

```sh
adb shell 'getprop | grep -E "ro\.boot\.(flash|verified|verity|vbmeta)"'
```

## 查看与取证命令

```sh
adb shell 'cat /proc/cmdline | tr " " "\n" | grep androidboot'
adb shell 'ls -l /dev/block/by-name/vbmeta*'
avbtool info_image --image vbmeta.img | head -40
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 开机提示「设备损坏，无法启动」 | 校验失败且已锁 | 刷回官方镜像 |
| 每次开机警告 5 秒 | 已解锁 | 正常现象，无法消除（除非上锁） |
| `orange` 但能启动 | 已解锁 | 同上 |
| 无法 OTA | 分区哈希与 `vbmeta` 不符 | 恢复全部官方分区 |

## 一句话

AVB 不是「防 Root」的机制，而是「让状态可判定」的机制。它把「设备是否被改过」变成一个可读的枚举值，检测方只需要读这个值。

[AVB 总览](https://source.android.com/docs/security/features/verifiedboot) · [AVB 源码](https://android.googlesource.com/platform/external/avb/) · [下一篇：vbmeta 结构与签名](02-vbmeta结构与签名.md)
