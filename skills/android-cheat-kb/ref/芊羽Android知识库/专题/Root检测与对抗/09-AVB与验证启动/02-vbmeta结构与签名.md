# vbmeta 结构与签名

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：头部字段随 `required_libavb_version` 演进，v2 起支持 `public_key_metadata`。

## 作用

`vbmeta` 镜像是一个自签名的元数据容器：头部说明「用什么算法、用什么公钥签的」，主体是描述符列表，尾部是签名。bootloader 先用内置根公钥验证它，再据其内容验证其他分区。

## 内容与格式

`AvbVBMetaImageHeader` 字段（按规范顺序）：

| 字段 | 长度 | 含义 |
| --- | --- | --- |
| `magic` | 4 | `AVB0` |
| `required_libavb_version_major` | 4 | 最低主版本 |
| `required_libavb_version_minor` | 4 | 最低次版本 |
| `authentication_data_block_size` | 8 | 认证数据块长度 |
| `auxiliary_data_block_size` | 8 | 辅助数据块长度 |
| `algorithm_type` | 4 | 签名算法 |
| `hash_offset`／`hash_size` | 8／8 | 头部哈希在辅助块中的位置 |
| `signature_offset`／`signature_size` | 8／8 | 签名位置 |
| `public_key_offset`／`public_key_size` | 8／8 | 公钥位置 |
| `public_key_metadata_offset`／`size` | 8／8 | 公钥元数据 |
| `descriptors_offset`／`size` | 8／8 | 描述符列表 |
| `rollback_index` | 8 | 防回滚计数 |
| `flags` | 4 | 位标志 |
| `rollback_index_location` | 4 | 回滚索引所在分区号 |
| `release_string` | 48 | 发行标识（ASCII） |
| `reserved` | 80 | 保留 |

算法枚举：

| 值 | 算法 |
| --- | --- |
| 0 | `NONE`（仅哈希，无签名） |
| 1 | `SHA256_RSA2048` |
| 2 | `SHA256_RSA4096` |
| 3 | `SHA256_RSA8192` |
| 4 | `SHA512_RSA2048` |
| 5 | `SHA512_RSA4096` |
| 6 | `SHA512_RSA8192` |

`flags` 位：

| 位 | 含义 |
| --- | --- |
| 0 | 禁用 `dm-verity`（`HASHTREE_DISABLED`） |
| 1 | 禁用验证（`VERIFICATION_DISABLED`） |

两位都置位等价于「不校验、不验证」，即 `fastboot --disable-verity --disable-verification` 的效果。

## 在启动链中的位置

bootloader 读 `vbmeta` 后：

1. 校验头部哈希（`hash` 字段覆盖头部其余部分）
2. 用内置根公钥校验签名
3. 解析描述符，逐分区校验
4. 依据 `flags` 决定是否跳过 verity／验证
5. 把结果写入内核命令行

## 在验证链中的位置

它是验证链的第二层（第一层是熔丝根公钥）。`vbmeta` 自身被签名，因此不能在不被发现的情况下改描述符。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 构建时 | `avbtool make_vbmeta_image` |
| 出厂 | 烧写 |
| OTA | 写入非活动槽 |
| `fastboot flash vbmeta` | 手工（改变验证状态） |

## 槽位与动态分区关系

A/B 设备有 `vbmeta_a`／`vbmeta_b`。

## 与 Root 的关系

| 操作 | 效果 |
| --- | --- |
| 保持原 `vbmeta` + 改分区 | 校验失败 |
| 用 `flags=3` 重签 | 关闭验证，`orange` |
| 用自定义密钥重签 + 上锁 | `yellow` |
| 不动 `vbmeta` + 不动被覆盖分区 | 维持原状态 |

第三行需要 bootloader 支持自定义密钥（多数零售机不支持）。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `ro.boot.vbmeta.digest` 与官方不符 | `vbmeta` 被替换 |
| `ro.boot.veritymode=disabled` | flags 被置位 |
| `ro.boot.verifiedbootstate` 非 `green` | 链上某环失败 |

```sh
adb shell 'getprop ro.boot.vbmeta.digest'
adb shell 'getprop ro.boot.vbmeta.size'
adb shell 'getprop ro.boot.vbmeta.hash_alg'
```

## 查看与取证命令

```sh
avbtool info_image --image vbmeta.img
avbtool info_image --image vbmeta.img --output_vbmeta_json out.json
avbtool calculate_vbmeta_digest --image vbmeta.img --hash_algorithm sha256
```

`info_image` 输出包含 `Algorithm`、`Rollback Index`、`Flags`、`Public key (sha1)`、以及每个描述符的详情。

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 无法启动 | 签名校验失败 | 刷回官方 `vbmeta` |
| 警告后能启动 | 已解锁 | 正常 |
| OTA 拒绝 | `vbmeta` 与分区不匹配 | 全部恢复官方 |
| 刷错后连 fastboot 都异常 | `vbmeta` 覆盖了 bootloader 相关分区 | EDL 救砖 |

## 一句话

`vbmeta` 是「签名的清单」。它自己不能伪造（有签名），但可以被替换成另一份合法清单（自定义密钥），代价是状态变成 `yellow`。

[AOSP AVB](https://source.android.com/docs/security/features/verifiedboot) · [avbtool 源码](https://android.googlesource.com/platform/external/avb/) · [下一篇：描述符四类](03-描述符四类.md)
