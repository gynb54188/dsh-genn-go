# OPPO（ColorOS）

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：分区名以官方文档与固件包为准，本篇列出的 `my_*` 系列需在目标机型上核对。

## ROM 与版本基线

| 项 | 说明 |
| --- | --- |
| ROM | ColorOS（国内）／部分海外为 OxygenOS |
| 版本基线 | ColorOS 12 起基于 Android 12；后续按年跟进 |
| 平台 | 高通骁龙为主，部分天玑 |

## 分区布局差异

OPPO 系（含一加、真我）最显著的特征是 `my_*` 系列分区，把系统按业务域切分：

| 分区 | 推测职责（文档未记载） |
| --- | --- |
| `my_bigball` | 主系统业务模块 |
| `my_product` | 产品定制 |
| `my_heytap` | 互联网服务（应用商店等） |
| `my_stock` | 预装应用 |
| `my_carrier` | 运营商定制 |
| `my_company` | 企业定制 |
| `my_preload` | 预置内容 |
| `my_manifest` | 清单与配置 |

另有保留区：

| 分区 | 说明 |
| --- | --- |
| `oplusreserve1`／`oplusreserve2` | OPPO 保留分区 |
| `opporeserve1`／`opporeserve2` | 同上（命名变体） |
| `reserve1` | 通用保留 |
| `special_preload` | 特殊预置 |

**文档未记载**：上述分区的实际职责与是否存在于目标机型，必须用 `ls /dev/block/by-name/` 确认。

## 动态分区与 A/B

| 项 | 说明 |
| --- | --- |
| `super` | 有，逻辑分区含 `system`／`vendor`／`product`／`my_*` |
| 槽位 | 新机型 A/B 或 Virtual A/B |
| 刷写 | `fastbootd` 刷逻辑分区 |

```sh
adb shell 'lpdump 2>/dev/null | grep "Name:"'
adb shell 'getprop ro.boot.slot_suffix'
```

## init_boot 存在性

Android 13+ 机型通常有 `init_boot`：

```sh
adb shell 'ls /dev/block/by-name/ | grep init_boot'
```

有则修补 `init_boot`，无则修补 `boot`。

## 刷机工具与解锁政策

| 项 | 说明 |
| --- | --- |
| 刷机 | `fastboot`／`fastbootd`；官方有深度测试工具 |
| 解锁 | 需申请「深度测试」，有名额与等待期；政策随版本收紧 |
| 保修 | 解锁后可能影响保修（以官方条款为准） |

解锁入口与条件随 ColorOS 版本变化，**文档未记载**：具体机型的申请入口与等待期。

## Root 落点

| 步骤 | 操作 |
| --- | --- |
| 1 | 解锁 bootloader（深度测试） |
| 2 | 提取 `init_boot.img` 或 `boot.img` |
| 3 | Magisk 修补 |
| 4 | `fastboot flash init_boot` |
| 5 | 重启验证 |

## 检测面差异

| 特点 | 说明 |
| --- | --- |
| 系统级风控组件 | `my_*` 分区中可能存在安全组件，持有较高权限 |
| 包列表检测 | 对管理器包名敏感 |
| 属性一致性 | 对 `ro.boot.*` 与 `cmdline` 一致性有校验 |
| 云服务联动 | 部分服务需登录账号，风控在服务端 |

## 采集命令

```sh
adb shell sh tools/dump_partition_layout.sh > oppo_layout.json
adb shell 'ls /dev/block/by-name/' | grep -E "^my_|reserve|preload"
adb shell 'getprop ro.build.version.opporom'
adb shell 'getprop ro.oplus.version'
```

## 文档未记载项

| 项 | 采集方法 |
| --- | --- |
| `my_*` 各分区实际职责 | 挂载后看内容，或解 `payload.bin` |
| 深度测试政策当前状态 | 官方社区公告 |
| 目标机型是否有 `init_boot` | `by-name` 清单 |
| 风控组件位置 | `pm list packages -s` + 路径反查 |

[AOSP 分区](https://source.android.com/docs/core/architecture/partitions) · [ColorOS 官方](https://www.coloros.com/) · [下一篇：一加](03-一加.md)
