# vendor_boot 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`vendor_boot` 随 GKI（Android 11+）引入；Android 12 起含 vendor ramdisk 与 DTB。

## 作用

`vendor_boot` 装厂商侧的启动材料：vendor ramdisk、设备树（DTB）、厂商追加的内核命令行。它让「内核通用、厂商定制」成为可能——同一个 GKI 内核可以配不同厂商的启动脚本与硬件描述。

## 内容与格式

vendor boot image 有自己的头部（`VNDRBOOT` magic），字段包括：

| 字段 | 含义 |
| --- | --- |
| `magic` | `VNDRBOOT` |
| `header_version` | 3 或 4 |
| `page_size` | 通常 2048／4096 |
| `kernel_addr`、`ramdisk_addr` | 加载地址 |
| `vendor_ramdisk_size` | vendor ramdisk 长度 |
| `cmdline` | 厂商命令行（最多 2048 字节） |
| `dtb_size` | DTB 长度 |
| `vendor_ramdisk_table_size` | 多 ramdisk 片段表（v4） |

解包：

```sh
magiskboot unpack vendor_boot.img     # 输出 ramdisk、dtb
unpack_bootimg --boot_img vendor_boot.img   # AOSP 工具，打印头部
```

## 在启动链中的位置

```text
bootloader 加载 boot（内核）+ vendor_boot（vendor ramdisk + DTB）
    ↓ 内核用 DTB 识别硬件
    ↓ 拼接 vendor ramdisk 与 init_boot 的通用 ramdisk
    ↓ 执行 /init
```

vendor ramdisk 与通用 ramdisk 是**拼接**关系，不是替代。两边的 `/init` 脚本都会参与第一阶段初始化。

## 在验证链中的位置

`vbmeta` 用 `hash` 描述符覆盖 `vendor_boot`。改动即校验失败。

| 情况 | 结果 |
| --- | --- |
| 原样 | 参与 `green` |
| 被改（加内核模块、改 rc） | `orange` |
| 关闭验证 | `veritymode=disabled` |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | bootloader 烧写 |
| OTA | 写入非活动槽 |
| `fastboot flash vendor_boot` | 手工刷写，A/B 需 `vendor_boot_a`／`vendor_boot_b` |

`vendor_boot` 与内核版本强绑定。刷入不匹配的 `vendor_boot` 会导致内核找不到硬件。

## 槽位与动态分区关系

A/B 设备有 `vendor_boot_a`／`vendor_boot_b`，不在 `super` 内。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep vendor_boot'
```

## 与 Root 的关系

KernelSU 的 LKM 模式常把 `kernelsu.ko` 放进 `vendor_boot` 的 vendor ramdisk，或放进 `vendor_dlkm`：

| 方案 | 落点 | 特点 |
| --- | --- | --- |
| LKM 放 vendor ramdisk | `vendor_boot` | 启动早期加载，不动内核 |
| LKM 放 `vendor_dlkm` | `vendor_dlkm` | 需内核支持模块加载 |
| 替换内核 | `boot` | 需 KMI 匹配 |

放 vendor ramdisk 的优势是不改内核镜像，OTA 后重新刷入即可。代价是改动了被 AVB 覆盖的分区。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| vendor ramdisk 内出现非原厂 `.ko` | 解包核对 |
| `lsmod` 出现非原厂模块 | 见下 |
| `vendor_boot` 哈希不匹配 | 需块设备权限 |

```sh
adb shell 'lsmod | awk "{print \$1}" | sort > /sdcard/loaded.txt'
adb shell 'ls /vendor_dlkm/lib/modules/*.ko 2>/dev/null | xargs -n1 basename | sed "s/.ko//" | sort > /sdcard/ondisk.txt'
adb shell 'diff /sdcard/loaded.txt /sdcard/ondisk.txt'
```

差异项即非原厂加载的模块。

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/vendor_boot*'
adb shell 'cat /proc/device-tree/model 2>/dev/null'
adb shell 'ls /proc/device-tree/ | head'
```

设备树路径反映实际硬件描述，与 `ro.product.device` 可交叉验证。

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 屏幕不亮 | DTB 不匹配 | 刷回官方 `vendor_boot` |
| 触摸失效 | DTB 中触摸节点错误 | 同上 |
| 内核 panic | vendor ramdisk 脚本错误 | 同上 |
| 模块加载失败 | `.ko` 与内核 ABI 不符 | 换匹配版本 |

`vendor_boot` 与 `dtbo` 都涉及硬件描述，刷错的表现相似（黑屏、触摸失效）。区分方法：`dtbo` 出错通常仍能进 fastboot 并看到内核日志，`vendor_boot` 出错可能连内核都起不来。

[AOSP vendor_boot](https://source.android.com/docs/core/architecture/partitions) · [GKI 启动](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [下一篇：dtbo](06-dtbo.md)
