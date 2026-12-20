# Magisk

<!-- freshness -->

> **适用版本**：Magisk v31.1　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：MagiskHide 已于 v24 移除，现行隐藏机制为 DenyList。

## 作用

最主流的 Root 方案：修补 `boot`／`init_boot`，以 Systemless 方式挂载模块，不改系统分区字节。

## 结构

```text
/data/adb/
├── magisk/          二进制、stub.apk、配置
├── modules/         模块
├── post-fs-data.d/  早期脚本
└── service.d/       晚期脚本
```

`magisk.db`（SQLite）存授权与 DenyList。

## 关键机制

| 机制 | 说明 |
| --- | --- |
| `magiskinit` | 替换 ramdisk 内 `init`，早期介入 |
| Systemless | overlay／bind 叠加，不改分区 |
| DenyList | 对名单进程切换挂载视图 |
| Zygisk | Zygote 内 native 注入 |
| `resetprop` | 改属性内存副本 |

## 版本要点

| 版本 | 变化 |
| --- | --- |
| v24 | 移除 MagiskHide，引入 DenyList |
| v26+ | Zygisk 稳定 |
| v31.1 | 当前基线 |

## 常用命令

```sh
adb shell 'su -c "magisk -v"'
adb shell 'su -c "magisk --denylist ls"'
adb shell 'su -c "magisk --denylist add <包名> <进程>"'
adb shell 'su -c "resetprop ro.debuggable 0"'
adb shell 'su -c "magisk --remove-modules"'   # 救砖用
```

## 检测面

| 痕迹 | 位置 |
| --- | --- |
| `/data/adb` | 文件 |
| `/debug_ramdisk` | 挂载点 |
| 管理器包名／stub | 包列表 |
| `magiskd` 进程 | `/proc` |
| DenyList 覆盖不到的属性 | 属性 |

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 刷了无 Root | 刷错分区 | 确认 `init_boot` |
| 开机卡 logo | 模块冲突 | `magisk --remove-modules` |
| 模块不生效 | 阶段错误 | 检查脚本位置 |

[返回模块库](../README.md) · [Magisk 模块开发](../../../路线/Magisk模块开发.md) · [DenyList 与 Zygisk 隐藏](../../Root检测与对抗/02-规避手法/01-DenyList与Zygisk隐藏.md)
