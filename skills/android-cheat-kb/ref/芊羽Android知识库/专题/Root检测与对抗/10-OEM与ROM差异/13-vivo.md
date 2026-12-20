# vivo（OriginOS／Funtouch）

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：vivo 解锁政策为国内最严格之一，Root 可行性受政策约束。

## ROM 与版本基线

| 项 | 说明 |
| --- | --- |
| ROM | 国内 OriginOS；海外 Funtouch OS |
| 版本基线 | OriginOS 3 起基于 Android 12 |
| 平台 | 高通骁龙／联发科天玑并存 |

## 分区布局差异

| 分区 | 说明 |
| --- | --- |
| `boot`／`init_boot` | 内核与 ramdisk |
| `vendor_boot`／`dtbo` | 厂商启动与设备树 |
| `vbmeta`／`vbmeta_system`／`vbmeta_vendor` | 验证链 |
| `super` | 动态分区 |
| `modem`／`efs`／`modemst*` | 基带与 IMEI（平台相关） |
| `persist`／`misc`／`metadata`／`frp`／`devinfo` | 状态与校准 |

vivo 特有的定制多在 `system_ext`／`product` 内（如 Jovi 服务），**非独立分区**（文档未记载）。

## 动态分区与 A/B

| 项 | 说明 |
| --- | --- |
| `super` | 有 |
| 槽位 | 新机型 A/B 或 Virtual A/B |
| 刷写 | `fastbootd` |

## init_boot 存在性

```sh
adb shell 'ls /dev/block/by-name/ | grep init_boot'
```

Android 13+ 机型有。

## 刷机工具与解锁政策

| 项 | 说明 |
| --- | --- |
| 刷机 | `fastboot`（部分机型受限）；官方售后工具 |
| 解锁 | 官方长期不开放普通用户解锁，需特定渠道（**以当前政策为准**） |
| 保修 | 解锁影响 |

**这是 vivo 系最大的障碍**：即使技术上可行，政策上往往不提供解锁入口。

## Root 落点

| 前提 | 说明 |
| --- | --- |
| 能解锁 | 才谈得上 Root |
| 不能解锁 | 只能依赖漏洞（不推荐，且随版本修复） |

若可解锁，流程与其他高通机型一致：修补 `init_boot`／`boot`。

## 检测面差异

| 特点 | 说明 |
| --- | --- |
| 系统级安全组件多 | 定制深，检测严格 |
| 云服务风控 | 账号联动 |
| 包名与属性双查 | 见 [包名签名与权限面](../01-检测面/05-包名签名与权限面.md) |

## 采集命令

```sh
adb shell sh tools/dump_partition_layout.sh > vivo_layout.json
adb shell 'getprop ro.vivo.os.version'
adb shell 'getprop ro.vivo.rom.version'
adb shell 'ls /dev/block/by-name/' | grep -E "init_boot|vbmeta|efs"
```

## 文档未记载项

| 项 | 采集方法 |
| --- | --- |
| 当前解锁政策 | 官方公告 |
| 定制组件的分区归属 | `pm path <包名>` |
| 天玑机型的联发科分区 | `by-name` |

[AOSP 分区](https://source.android.com/docs/core/architecture/partitions) · [vivo 官网](https://www.vivo.com.cn/) · [下一篇：iQOO](14-iQOO.md)
