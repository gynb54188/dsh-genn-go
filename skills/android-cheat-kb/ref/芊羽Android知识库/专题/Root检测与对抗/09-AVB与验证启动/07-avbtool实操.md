# avbtool 实操

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`avbtool` 为 Python 脚本，随 AOSP `external/avb` 发布。

## 作用

`avbtool` 是 AVB 的唯一官方工具：查镜像、算哈希、加脚注、生成 `vbmeta`、验证签名。

## 内容与格式

获取方式：

```sh
# 从 AOSP 取
git clone https://android.googlesource.com/platform/external/avb
python avb/avbtool.py --help
```

主要子命令：

| 命令 | 用途 |
| --- | --- |
| `info_image` | 打印镜像结构 |
| `verify_image` | 验证签名与哈希 |
| `calculate_vbmeta_digest` | 算 `vbmeta` 摘要 |
| `add_hash_footer` | 给小分区加哈希脚注 |
| `add_hashtree_footer` | 给大分区加 Merkle 树 |
| `make_vbmeta_image` | 生成 `vbmeta` |
| `extract_public_key` | 提取公钥 |
| `calculate_vbmeta_digest` | 算摘要（用于 `ro.boot.vbmeta.digest`） |

## 在启动链中的位置

工具本身不在启动链上，但产出的镜像在。理解工具的输出，才能理解 bootloader 的判断依据。

## 在验证链中的位置

`verify_image` 可离线复现 bootloader 的校验逻辑，是排查「为什么校验失败」的首选手段。

## 谁写入、谁更新

构建系统调用；用户手工使用时需注意参数必须与设备实际布局一致。

## 槽位与动态分区关系

`--partition_size` 必须与实际分区大小一致，否则刷入后越界。

```sh
adb shell 'blockdev --getsize64 /dev/block/by-name/boot_a 2>/dev/null'
```

## 与 Root 的关系

| 用途 | 命令 |
| --- | --- |
| 确认 Magisk 修补后的镜像是否破坏 AVB | `info_image` 对比 |
| 检查 `vbmeta` 的 flags | `info_image` |
| 提取公钥做指纹比对 | `extract_public_key` |
| 生成关闭验证的 `vbmeta` | `make_vbmeta_image --flags 3` |

## 检测信号

```sh
# 分区是否带 AVB 脚注
avbtool info_image --image boot.img

# vbmeta 摘要（与 ro.boot.vbmeta.digest 对照）
avbtool calculate_vbmeta_digest --image vbmeta.img --hash_algorithm sha256
```

## 查看与取证命令

### 查看

```sh
avbtool info_image --image vbmeta.img
avbtool info_image --image boot.img
avbtool info_image --image system.img | head -30
```

输出关键行：

```text
Algorithm:                SHA256_RSA4096
Rollback Index:           20251205
Flags:                    0
Release String:           'avbtool 1.3.0'
Descriptors:
    Hash descriptor:
      Image Size:         67108864 bytes
      Hash Algorithm:     sha256
      Partition Name:     boot
      Salt:               xxxx
      Digest:             xxxx
      Flags:              0
```

### 生成

```sh
# 给 boot 加哈希脚注
avbtool add_hash_footer \
  --image boot.img \
  --partition_name boot \
  --partition_size 67108864 \
  --key avb_key.pem \
  --algorithm SHA256_RSA4096

# 生成 vbmeta（含两个子链）
avbtool make_vbmeta_image \
  --output vbmeta.img \
  --key avb_key.pem \
  --algorithm SHA256_RSA4096 \
  --chain_partition vbmeta_system:1:avb_system_key.pem \
  --chain_partition vbmeta_vendor:2:avb_vendor_key.pem

# 关闭验证
avbtool make_vbmeta_image --output vbmeta_disabled.img --flags 3 --padding_size 4096
```

`--flags 3` 同时置位「禁用 verity」与「禁用验证」。

### 验证

```sh
avbtool verify_image --image vbmeta.img --key avb_pub.pem
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `add_hash_footer` 报大小不符 | `--partition_size` 与设备不一致 | 查实际分区大小 |
| `verify_image` 失败 | 公钥不匹配或镜像被改 | 用正确公钥重验 |
| 刷入后无法启动 | 签名算法与 bootloader 支持的不符 | 用设备支持的算法 |
| `info_image` 报 magic 错 | 不是 AVB 镜像 | 确认文件类型 |

## 实践建议

1. 先 `info_image` 看清原镜像，再动手。
2. 保留原镜像与公钥，出问题能对照。
3. `--partition_size` 宁可查两次，不要估。
4. 关闭验证前确认回滚保护状态，两者独立。

[AOSP avbtool](https://android.googlesource.com/platform/external/avb/) · [AVB 文档](https://source.android.com/docs/security/features/verifiedboot) · [下一篇：boot state 传播](08-boot-state传播.md)
