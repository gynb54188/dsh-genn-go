# boot 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：Android 12 及以下 `boot` 含通用 ramdisk；Android 13 起 ramdisk 移到 `init_boot`。

## 作用

`boot` 装内核。没有它设备无法启动；内核版本决定了驱动、SELinux 策略、`/proc` 内容与 KMI。

Android 13 起 `boot` 只放 GKI（Generic Kernel Image）内核，通用 ramdisk 拆到 `init_boot`。这个拆分是 GKI 的要求：内核由 Google 统一维护，ramdisk 随系统版本变化。

## 内容与格式

boot image 结构（header v3／v4）：

| 字段 | 含义 |
| --- | --- |
| `magic` | `ANDROID!` |
| `header_version` | 3 或 4（v4 增加 `boot_signature_size`） |
| `kernel_size` | 内核镜像长度 |
| `ramdisk_size` | ramdisk 长度（Android 13+ 通常为 0） |
| `os_version` | 内核版本编码 |
| `header_size` | 头部长度 |
| `cmdline` | 追加的内核命令行 |
| `page_size` | 通常 2048 或 4096 |

解包：

```sh
magiskboot unpack boot.img          # 输出 kernel、ramdisk.cpio、dtb
magiskboot cpio ramdisk.cpio "ls"   # 若 ramdisk 非空
```

## 在启动链中的位置

bootloader 校验 `vbmeta` 中 `boot` 的描述符，通过后加载内核并跳转。内核启动后：

1. 解压内置或外置 ramdisk
2. 挂载为初始根（`/`）
3. 执行 `/init`

Android 13+ 的 `/init` 来自 `init_boot` 的 ramdisk，不是 `boot`。

## 在验证链中的位置

`vbmeta` 用 `hash` 描述符覆盖 `boot`（整分区哈希，因为分区小）。任何字节改动都会导致校验失败。

| 状态 | 结果 |
| --- | --- |
| 哈希匹配 + bootloader 已锁 | `green` |
| 哈希不匹配 | 拒绝启动或 `orange` |
| 关闭验证 | `orange` + `veritymode=disabled` |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | bootloader 烧写 |
| OTA | 写入非活动槽的 `boot` |
| `fastboot flash boot` | 手工刷写（A/B 设备需指定 `boot_a`／`boot_b`） |
| Magisk 修补 | 在设备上生成 patched 镜像后刷入 |

## 槽位与动态分区关系

A/B 设备有 `boot_a` 与 `boot_b`，不在 `super` 内。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep boot'
adb shell 'getprop ro.boot.slot_suffix'
```

刷写必须对准当前运行槽，否则「刷了没生效」。

## 与 Root 的关系

三条路径：

| 方案 | 做法 | 影响 |
| --- | --- | --- |
| Magisk（Android 12 及以下） | 替换 ramdisk 内 `init` 为 `magiskinit` | 改 `boot` |
| Magisk（Android 13+） | 改 `init_boot`，`boot` 不动 | `boot` 保持原样 |
| KernelSU GKI 模式 | 替换内核 | 改 `boot` |
| KernelSU LKM 模式 | 不动 `boot`，模块放 `vendor_boot`／`vendor_dlkm` | `boot` 保持原样 |

「不动 `boot`」有实际价值：OTA 更容易，`vbmeta` 中 `boot` 的哈希仍匹配。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| 内核版本与官方不符 | `uname -r` 对比同型号零售机 |
| `boot` 哈希不匹配 | 需读块设备，通常只有系统侧可做 |
| ramdisk 内 `init` 非原版 | 解包核对（Android 12 及以下） |
| `ro.boot.verifiedbootstate` 非 `green` | 改过即触发 |

## 查看与取证命令

```sh
# 当前内核
adb shell 'uname -a'
adb shell 'cat /proc/version'

# 备份当前槽的 boot
adb shell 'su -c "dd if=/dev/block/by-name/boot$(getprop ro.boot.slot_suffix) of=/sdcard/boot.img"'
adb pull /sdcard/boot.img

# 头部信息
magiskboot unpack boot.img 2>&1 | head -20
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 卡 logo、无 adb | 内核不匹配 | 刷回备份 `boot` |
| 能进 fastboot | 内核加载失败 | 同上 |
| 刷写报 `FAILED (remote: partition not found)` | 槽位名写错 | 用 `boot_a`／`boot_b` |
| OTA 失败 | `boot` 哈希与 `vbmeta` 不符 | 先恢复原镜像 |

刷 `boot` 前必须备份，且备份要带槽位后缀。没有备份时只能找同版本官方固件提取。

[AOSP 分区：boot](https://source.android.com/docs/core/architecture/partitions) · [GKI](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [Magisk 安装](https://topjohnwu.github.io/Magisk/install.html) · [下一篇：init_boot](04-init_boot.md)
