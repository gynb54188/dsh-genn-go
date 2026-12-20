# chained vbmeta

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`chain_partition` 描述符自 libavb 1.0 起支持，Android 10 起普遍使用。

## 作用

链式 vbmeta 解决「多方签名」问题：Google 签系统分区，OEM 签厂商分区，两边互不持有对方私钥。

```text
vbmeta（Google 或 OEM 顶级）
├── hash: boot
├── hash: init_boot
├── chain_partition: vbmeta_system → 用 Google 公钥
└── chain_partition: vbmeta_vendor → 用 OEM 公钥
```

## 内容与格式

`chain_partition` 描述符字段：

| 字段 | 含义 |
| --- | --- |
| `rollback_index_location` | 回滚索引槽位 |
| `partition_name` | 子 `vbmeta` 所在分区名 |
| `public_key` | 子 `vbmeta` 的签名公钥（完整公钥，非哈希） |

子 `vbmeta` 是完整的 `vbmeta` 镜像，有自己的描述符列表。

常见布局：

| 子分区 | 覆盖 |
| --- | --- |
| `vbmeta_system` | `system`、`system_ext`、`product` |
| `vbmeta_vendor` | `vendor`、`odm`、`vendor_dlkm`、`odm_dlkm` |

## 在启动链中的位置

```text
bootloader 校验 vbmeta（用内置根公钥）
    ↓ 遇到 chain_partition
用描述符中的 public_key 校验 vbmeta_system
    ↓ 递归处理其描述符
同样处理 vbmeta_vendor
    ↓
全部通过 → green
```

递归深度通常为 2 层（顶级 → 子级）。

## 在验证链中的位置

链式结构让「谁签什么」变得清晰：

| 签名方 | 覆盖范围 |
| --- | --- |
| Google | 顶级 `vbmeta`、`vbmeta_system` |
| OEM | `vbmeta_vendor` |
| ODM | 部分机型的 `vbmeta_odm` |

这也解释了为什么「换 ROM 后厂商分区校验失败」：`vbmeta_vendor` 还是旧的，但 `vendor` 内容变了。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 构建时 | `avbtool make_vbmeta_image --chain_partition` |
| OTA | 各子 `vbmeta` 独立更新 |
| `fastboot flash vbmeta_vendor` | 手工（改变验证状态） |

## 槽位与动态分区关系

A/B 设备每个槽位有完整的 vbmeta 链：`vbmeta_a`、`vbmeta_system_a`、`vbmeta_vendor_a`。

```sh
adb shell 'ls /dev/block/by-name/ | grep vbmeta'
```

## 与 Root 的关系

| 操作 | 影响 |
| --- | --- |
| 改 `system` | 需同时改 `vbmeta_system`（否则失败） |
| 改 `vendor` | 需同时改 `vbmeta_vendor` |
| 只改顶级 `vbmeta` | 子链仍会校验失败 |
| 关闭验证（顶级 flags） | 整链跳过 |

最后一行是关键：顶级 `vbmeta` 的 `VERIFICATION_DISABLED` 标志会跳过整个链，因此 `fastboot --disable-verification flash vbmeta` 对全部分区生效。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| 子 `vbmeta` 缺失 | 链断裂，校验失败 |
| 子 `vbmeta` 公钥与官方不符 | 被替换 |
| `vbmeta_vendor` 版本与 `vendor` 不符 | 分区单独替换 |

```sh
adb shell 'getprop | grep -i vbmeta'
adb shell 'ls -l /dev/block/by-name/ | grep vbmeta'
```

## 查看与取证命令

```sh
avbtool info_image --image vbmeta.img | grep -B2 -A6 "Chain partition"
avbtool info_image --image vbmeta_system.img | head -20
avbtool info_image --image vbmeta_vendor.img | head -20
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 校验失败但顶级 `vbmeta` 正常 | 子链问题 | 刷回对应子 `vbmeta` |
| 换 ROM 后无法启动 | `vbmeta_vendor` 与 `vendor` 不配套 | 刷配套版本 |
| 关闭验证后正常 | 子链某环失败 | 恢复官方或保持关闭 |

## 一句话

链式 vbmeta 是「分层信任」的工程实现：每一方只签自己负责的分区，bootloader 通过描述符把它们串成一条链。理解这条链，才能判断「改哪个分区需要动哪份 vbmeta」。

[AOSP AVB 链式分区](https://source.android.com/docs/security/features/verifiedboot) · [libavb](https://android.googlesource.com/platform/external/avb/) · [下一篇：rollback index](06-rollback-index.md)
