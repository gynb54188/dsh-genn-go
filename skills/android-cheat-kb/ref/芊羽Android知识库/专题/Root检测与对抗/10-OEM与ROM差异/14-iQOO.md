# iQOO

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：iQOO 为 vivo 子品牌，共用 OriginOS 底层与解锁政策。

## ROM 与版本基线

| 项 | 说明 |
| --- | --- |
| ROM | OriginOS（iQOO 定制） |
| 版本基线 | 与 vivo 同步 |
| 平台 | 高通骁龙／联发科天玑 |

## 分区布局差异

与 vivo 一致：

| 分区 | 说明 |
| --- | --- |
| `boot`／`init_boot`／`vendor_boot`／`dtbo` | 同 vivo |
| `vbmeta` 家族 | 同 vivo |
| `super` | 动态分区 |
| `modem`／`efs`／`modemst*` | 基带与 IMEI |
| `persist`／`misc`／`metadata`／`frp`／`devinfo` | 状态与校准 |

游戏向机型（Neo／数字系列）可能带性能调度组件，位于 `vendor`／`product`，非独立分区。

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

## 刷机工具与解锁政策

| 项 | 说明 |
| --- | --- |
| 刷机 | `fastboot`（受政策约束） |
| 解锁 | 与 vivo 同政策 |
| 保修 | 解锁影响 |

## Root 落点

| 前提 | 说明 |
| --- | --- |
| 可解锁 | 修补 `init_boot`／`boot` |
| 不可解锁 | 无常规路径 |

## 检测面差异

| 特点 | 说明 |
| --- | --- |
| 与 vivo 同源 | 检测组件一致 |
| 游戏模式 | 读进程列表 |
| 云服务风控 | 账号联动 |

## 采集命令

```sh
adb shell sh tools/dump_partition_layout.sh > iqoo_layout.json
adb shell 'getprop ro.vivo.os.version'
adb shell 'getprop ro.product.model'
adb shell 'ls /dev/block/by-name/' | grep -E "init_boot|super"
```

## 文档未记载项

| 项 | 采集方法 |
| --- | --- |
| 具体机型解锁可行性 | 官方公告 |
| 游戏组件的分区归属 | `pm path` |
| 天玑机型私有分区 | `by-name` |

[AOSP 分区](https://source.android.com/docs/core/architecture/partitions) · [iQOO 官网](https://www.iqoo.com/) · [下一篇：三星](15-三星.md)
