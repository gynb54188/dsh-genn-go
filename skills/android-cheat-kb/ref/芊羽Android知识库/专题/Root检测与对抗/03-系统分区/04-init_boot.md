# init_boot 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：Android 11–12 的通用 ramdisk 位于 `boot`；Android 13 起独立为 `init_boot`。

## 作用

`init_boot` 装通用 ramdisk（generic ramdisk）。它是 Android 13 引入的新分区，原因是 GKI 要求 `boot` 只包含内核，而 ramdisk 需要随系统版本独立更新。

对 Root 的意义：**Android 13+ 的 Magisk 补丁目标是 `init_boot`，不是 `boot`**。这是当前最常见的刷错分区事故。

## 内容与格式

`init_boot` 是标准 boot image 格式，但 `kernel_size` 为 0，只有 ramdisk：

| 字段 | 典型值 |
| --- | --- |
| `magic` | `ANDROID!` |
| `header_version` | 4 |
| `kernel_size` | 0 |
| `ramdisk_size` | 数 MB |
| `page_size` | 4096 |

ramdisk 是 gzip 压缩的 cpio：

```sh
magiskboot unpack init_boot.img
magiskboot cpio ramdisk.cpio "ls" | head -20
```

内容包含 `/init`、`/init.rc`、`/system/bin/` 下的早期工具、以及 `first_stage_ramdisk` 相关脚本。

## 在启动链中的位置

```text
bootloader 加载 boot（内核）与 init_boot（ramdisk）
    ↓ 内核把 init_boot 的 ramdisk 挂为初始根
    ↓ 执行 /init（第一阶段）
init 挂载 /system、/vendor 等
    ↓ 切换到第二阶段 init
```

`/init` 在 ramdisk 里，因此替换它就能在挂载系统分区之前介入——这正是 Magisk 需要的时机。

## 在验证链中的位置

`vbmeta` 用 `hash` 描述符覆盖 `init_boot`。改一个字节即校验失败。

| 状态 | 结果 |
| --- | --- |
| 原样 | 参与 `green` |
| 被 Magisk 修补 | 校验失败 → `orange`（除非重签 `vbmeta`） |
| 关闭验证 | `veritymode=disabled` |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | bootloader 烧写 |
| OTA | 写入非活动槽 |
| `fastboot flash init_boot` | 手工刷写，A/B 需 `init_boot_a`／`init_boot_b` |
| Magisk | 设备内修补后刷入 |

## 槽位与动态分区关系

A/B 设备有 `init_boot_a`／`init_boot_b`，不在 `super` 内。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep init_boot'
```

部分机型（Android 13 但保留旧分区布局）没有 `init_boot`，ramdisk 仍在 `boot`。判断方法见下节。

## 与 Root 的关系

判断该刷哪个分区：

```sh
adb shell 'ls /dev/block/by-name/ | grep -c init_boot'
```

| 结果 | 修补目标 |
| --- | --- |
| ≥1 | `init_boot` |
| 0 且 Android 13+ | `boot`（该机型未拆分） |
| 0 且 Android ≤12 | `boot` |

Magisk 应用会自动识别并提示，但手工 `dd` + `fastboot flash` 时必须自己判断。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| ramdisk 内 `init` 被替换为 `magiskinit` | 解包可确认 |
| `init_boot` 哈希不匹配 | 需块设备读取权限 |
| `ro.boot.verifiedbootstate` 非 `green` | 改过即触发 |
| `/debug_ramdisk` 目录存在 | Magisk 把 ramdisk 内容映射到此处 |

最后一条是最实用的运行时判据：Magisk 会把 ramdisk 内容挂到 `/debug_ramdisk`，普通设备没有这个目录。

```sh
adb shell 'ls -ld /debug_ramdisk'
```

## 查看与取证命令

```sh
# 备份
adb shell 'su -c "dd if=/dev/block/by-name/init_boot$(getprop ro.boot.slot_suffix) of=/sdcard/init_boot.img"'
adb pull /sdcard/init_boot.img

# 结构
magiskboot unpack init_boot.img
ls -l init_boot.img

# 是否已被修补
magiskboot cpio ramdisk.cpio "exists init" && echo "has init"
magiskboot cpio ramdisk.cpio "ls" | grep -i magisk
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 刷了 `boot` 但无 Root | 目标应为 `init_boot` | 重刷 `init_boot` |
| 刷了 `init_boot` 卡 logo | 镜像损坏或版本不符 | 刷回备份 |
| OTA 后 Root 消失 | 新槽 `init_boot` 未修补 | 重新修补 |
| 无法进入 recovery | ramdisk 内脚本出错 | 刷回官方 `init_boot` |

第三条属正常现象：OTA 写入另一槽，Root 需重新做。

[AOSP 分区：init_boot](https://source.android.com/docs/core/architecture/partitions) · [GKI 与 ramdisk](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [下一篇：vendor_boot](05-vendor_boot.md)
