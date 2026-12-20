# KernelSU 与 KernelSU Next

<!-- freshness -->

> **适用版本**：KernelSU v3.3.1 / KernelSU Next v3.4.2　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：两者为并行分支，模块与配置不完全互通。

## 作用

内核态 Root 方案：在内核中实现授权，用户态只提供管理器。优点是痕迹少（无 `magiskd` 类守护进程）。

## 两种集成模式

| 模式 | 落点 | 特点 |
| --- | --- | --- |
| GKI | 替换 `boot` 内核 | 需 KMI 匹配 |
| LKM | `kernelsu.ko` 放 `vendor_boot`／`vendor_dlkm` | 不改内核镜像 |

## 与 Magisk 的差异

| 项 | Magisk | KernelSU |
| --- | --- | --- |
| 授权实现 | 用户态守护 | 内核 |
| 模块机制 | 完整（脚本、WebUI） | 兼容 Magisk 模块 |
| 隐藏 | DenyList | 内置 umount + 管理器包名 |
| 痕迹 | `magiskd`、`/data/adb/magisk` | `ksud`、`/data/adb/ksu` |

## 配置

```sh
adb shell 'su -c "ls /data/adb/ksu"'
adb shell 'su -c "cat /data/adb/ksu/module.prop 2>/dev/null"'
```

App Profile 可对单个应用限定 Root 权限，是「最小授权」的实现。

## KernelSU Next

| 项 | 说明 |
| --- | --- |
| 版本 | v3.4.2 |
| 定位 | 社区分支，功能跟进更快 |
| 兼容 | 模块基本通用，配置路径不同 |

## 检测面

| 痕迹 | 位置 |
| --- | --- |
| `/data/adb/ksu` | 文件 |
| `ksud` 进程 | `/proc` |
| 内核模块（LKM） | `lsmod` |
| 管理器包名 | 包列表 |

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 刷入后无 Root | LKM 未加载 | 检查 `lsmod` |
| 开机卡 logo | 内核不匹配 | 刷回 |
| 模块不生效 | 分支不兼容 | 换对应版本 |

[返回模块库](../README.md) · [KernelSU 文档](https://kernelsu.org/zh_CN/guide/what-is-kernelsu.html) · [Root 生态](../../Root生态/02-KernelSU/README.md)
