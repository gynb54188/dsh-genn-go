# 文件系统与目录

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：目录布局以 AOSP 官方文档为准；Magisk 等第三方创建的目录单独标注。

上一卷讲的是**块设备分区**（`boot`、`super`、`vbmeta`）。本卷讲**挂载后的目录树**：`/`、`/system`、`/vendor`、`/data`、`/sdcard`、`/mnt`、`/etc`、`/proc` 这些路径各自是什么、由谁挂载、装什么、权限如何。

两者不是一回事。`/etc` 不是分区，是符号链接；`/sdcard` 不是分区，是 FUSE 视图；`/mnt` 是挂载目录的集合。

## 篇目

| 篇 | 路径 | 类型 |
| --- | --- | --- |
| [01](01-根目录全景.md) | `/` | 根目录与挂载模型 |
| [02](02-system与system_ext.md) | `/system`、`/system_ext` | 只读系统分区挂载点 |
| [03](03-vendor与odm与product.md) | `/vendor`、`/odm`、`/product` | 厂商与产品挂载点 |
| [04](04-data.md) | `/data` | 用户数据（FBE） |
| [05](05-sdcard与storage.md) | `/sdcard`、`/storage` | 模拟存储与 FUSE |
| [06](06-mnt.md) | `/mnt` | 挂载视图集合 |
| [07](07-etc.md) | `/etc` | 符号链接与配置目录 |
| [08](08-proc与sys.md) | `/proc`、`/sys` | 内核虚拟文件系统 |
| [09](09-dev与dev-block.md) | `/dev`、`/dev/block` | 设备节点 |
| [10](10-apex与dlkm.md) | `/apex`、`/system_dlkm` 等 | 模块挂载点 |
| [11](11-persist-metadata-cache-config.md) | `/persist`、`/metadata`、`/cache`、`/config` | 状态与临时 |
| [12](12-其他根目录.md) | `/bin`、`/sbin`、`/init`、`/linkerconfig`、`/postinstall`、`/acct`、`/d`、`/debug_ramdisk` | 其余条目 |
| [13](13-符号链接总表.md) | 全部 symlink | 链接目标与用途 |
| [14](14-权限与SELinux标签.md) | 权限模型 | 模式位与上下文 |
| [15](15-取证命令总表.md) | 命令 | 一次采集全部信息 |

## 数据来源

| 来源 | 用途 |
| --- | --- |
| [AOSP 分区与挂载](https://source.android.com/docs/core/architecture/partitions) | 分区与挂载点对应 |
| [Android 数据存储](https://developer.android.com/training/data-storage) | `/data`、`/sdcard` 的应用视角 |
| [Android 分区存储](https://developer.android.com/training/data-storage/shared) | `/storage` 与 FUSE 语义 |
| [init 语言与挂载](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) | `mount`、`symlink` 指令 |
| [Linux proc(5)](https://man7.org/linux/man-pages/man5/proc.5.html) | `/proc` 内容 |
| [Linux tmpfs](https://man7.org/linux/man-pages/man5/tmpfs.5.html) | 内存文件系统 |

## 约定

- 「AOSP 定义」表示官方文档或源码明确写了。
- 「平台／厂商定义」表示由 SoC 或 OEM 决定，文档未必覆盖。
- 「第三方创建」表示由 Magisk、KernelSU 等创建，非 Android 原生。
- 「文档未记载」表示官方文档没有明确说明，本库不臆测。

[返回专题](../README.md) · [下一篇：根目录全景](01-根目录全景.md)
