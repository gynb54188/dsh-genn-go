# AVB 与 vbmeta 重签

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：重签后状态为 `yellow`，需 bootloader 支持自定义密钥。

## 作用

重签 `vbmeta` 是「让自制镜像合法」的唯一路径，代价是从 `green` 变成 `yellow`。

## 内容与格式

| 步骤 | 工具 |
| --- | --- |
| 生成密钥 | `openssl genrsa`／`avbtool` |
| 给分区加脚注 | `avbtool add_hash_footer` |
| 生成 vbmeta | `avbtool make_vbmeta_image` |
| 刷入 | `fastboot flash vbmeta` |
| 上锁 | `fastboot flashing lock` |

## 在启动链中的位置

bootloader 用内置公钥校验 `vbmeta`；若设备允许自定义密钥（开发版／部分机型），则接受自签 `vbmeta`。

## 在验证链中的位置

重签改变了「谁签的」，但保持了「内容与签名一致」。因此校验通过，状态为 `yellow`。

## 谁写入、谁更新

用户自行构建；零售机型多数不支持。

## 槽位与动态分区关系

A/B 设备需分别处理两个槽的 `vbmeta`。

## 与 Root 的关系

| 目标 | 可行性 |
| --- | --- |
| 零售机重签 | 多数不可（bootloader 不认） |
| 开发机／Pixel | 可 |
| 自建 ROM | 可 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `verifiedbootstate=yellow` | 自签名 |
| 公钥指纹与官方不符 | `avbtool info_image` |
| 仍为 `orange` | 重签失败或未上锁 |

## 查看与取证命令

```sh
avbtool info_image --image vbmeta.img | grep -i "Public key"
adb shell 'getprop ro.boot.verifiedbootstate'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 刷入后无法启动 | bootloader 不认该公钥 | 刷回官方 |
| 上锁后变砖 | 镜像不完整 | 解锁恢复 |
| 状态仍 `orange` | 未重新上锁 | 上锁 |

## 风险

上锁后若镜像有问题，部分机型**无法再解锁**。这是重签流程最大的风险点。

[返回 BL/TEE 卷](README.md) · [vbmeta 结构与签名](../09-AVB与验证启动/02-vbmeta结构与签名.md) · [下一篇：KeyMint 信任链](03-KeyMint信任链.md)

[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot) · [Android 密钥证明](https://developer.android.com/privacy-and-security/security-key-attestation)
