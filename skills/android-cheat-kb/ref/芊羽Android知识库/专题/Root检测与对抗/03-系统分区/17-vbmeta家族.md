# vbmeta 家族

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：AVB 2.0 自 Android 8 起；chained vbmeta 自 Android 10 起普及。

## 作用

`vbmeta` 存验证启动元数据。它不装代码，只装「谁应该是什么样」的签名描述。bootloader 依据它判断每个分区是否可信。

家族成员：

| 分区 | 覆盖范围 |
| --- | --- |
| `vbmeta` | 顶层，通常含 `boot`、`init_boot`、`dtbo`、`system`、`vendor` 等 |
| `vbmeta_system` | `system`、`system_ext`、`product`（部分机型） |
| `vbmeta_vendor` | `vendor`、`odm`、`vendor_dlkm`、`odm_dlkm` |
| `vbmeta_system_b` 等 | A/B 设备的对应槽位 |

拆分的原因：让不同供应商各自签名自己的分区。Google 签 `vbmeta_system`，OEM 签 `vbmeta_vendor`，通过 `chain_partition` 描述符串联。

## 内容与格式

`vbmeta.img` 结构：

| 字段 | 含义 |
| --- | --- |
| `magic` | `AVB0` |
| `required_libavb_version_major/minor` | 最低 libavb 版本 |
| `algorithm_type` | 签名算法（RSA2048／RSA4096／EC） |
| `public_key` | 公钥 |
| `public_key_metadata` | 可选元数据 |
| `descriptors` | 描述符列表 |
| `rollback_index` | 防回滚计数 |
| `flags` | 位标志：是否禁用 verity／验证 |
| `release_string` | 发行标识 |

```sh
avbtool info_image --image vbmeta.img
avbtool info_image --image vbmeta_system.img
```

## 在启动链中的位置

```text
bootloader 读 vbmeta
    ↓ 校验 vbmeta 自身签名（用内置公钥）
    ↓ 遍历描述符，校验对应分区
    ↓ 遇到 chain_partition → 递归校验子 vbmeta
    ↓ 全部通过 → 设置 verifiedbootstate
```

## 在验证链中的位置

它就是验证链本身。详见 [AVB 与验证启动](../09-AVB与验证启动/README.md)。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 写入非活动槽 |
| `fastboot flash vbmeta` | 手工刷写（会改变验证状态） |

## 槽位与动态分区关系

A/B 设备有 `vbmeta_a`／`vbmeta_b`，`vbmeta_system_a`／`vbmeta_system_b` 等。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep vbmeta'
```

## 与 Root 的关系

| 操作 | 后果 |
| --- | --- |
| 改 `boot` 但不改 `vbmeta` | 校验失败 → `orange` |
| 关闭验证（`flags=2`） | `veritymode=disabled`，`orange` |
| 用自定义密钥重签 | `yellow`（需 bootloader 支持） |
| 保持原样 + 不动被覆盖分区 | 维持 `green` |

第四行是隐藏方案追求的目标：不改被覆盖的分区（如用 LKM 而非替换内核，用 Systemless 而非改系统），从而不必动 `vbmeta`。

## 检测信号

| 判据 | 命令 | 说明 |
| --- | --- | --- |
| `ro.boot.verifiedbootstate` | `getprop` | 非 `green` 即可疑 |
| `ro.boot.veritymode` | `getprop` | 非 `enforcing` 即可疑 |
| `ro.boot.vbmeta.device_state` | `getprop` | `locked`／`unlocked` |
| `ro.boot.vbmeta.digest` | `getprop` | 当前 vbmeta 摘要 |

```sh
adb shell 'getprop | grep vbmeta'
```

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/vbmeta*'
adb shell 'getprop ro.boot.vbmeta.device_state'
avbtool info_image --image vbmeta.img | head -30
avbtool calculate_vbmeta_digest --image vbmeta.img
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 开机提示「设备损坏」 | 校验失败 | 刷回官方 `vbmeta` 与对应分区 |
| 无法 OTA | `vbmeta` 与分区不符 | 全部恢复官方 |
| 刷错 `vbmeta` 无法开机 | 公钥不匹配 | 刷回原 `vbmeta` |

`vbmeta` 是所有分区中最不能出错的一个：它错了，设备直接拒绝启动。

[AVB 总览](https://source.android.com/docs/security/features/verifiedboot) · [vbmeta 结构](https://android.googlesource.com/platform/external/avb/) · [下一篇：misc](18-misc.md)
