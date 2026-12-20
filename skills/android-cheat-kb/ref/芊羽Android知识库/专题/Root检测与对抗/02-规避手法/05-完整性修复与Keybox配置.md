# 完整性修复与 Keybox 配置

<!-- freshness -->

> **适用版本**：TrickyStore 1.4.1 / PlayIntegrityFork v19　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：原版 PlayIntegrityFix 已停更，仅列替代关系

## 两个独立问题

远程判据失败通常有两个不同原因，混在一起排查会做无用功。

| 问题 | 表现 | 处理方向 |
| --- | --- | --- |
| 指纹不匹配 | `MEETS_DEVICE_INTEGRITY` 缺失，`deviceAttributes` 与实际机型不符 | 修复指纹 |
| 证明链不可信 | 有标签但被服务端拒绝，或 `RootOfTrust` 字段异常 | 配置 keybox |

前者靠改属性与指纹，后者靠向 Keystore 提供可验证的证明材料。

## 指纹修复

`PlayIntegrityFork` 一类模块的作用是提供一份与当前系统版本匹配的 `pif.json`，让框架在属性层与 native 层同时返回该机型的取值。

配置位置随版本不同，常见两处：

```sh
adb shell 'ls /data/adb/modules/playintegrityfix/pif.json'
adb shell 'ls /data/adb/pif.json'
```

字段结构：

```json
{
  "MANUFACTURER": "Google",
  "MODEL": "Pixel 8 Pro",
  "FINGERPRINT": "google/husky/husky:15/AP4A.250105.002/12523441:user/release-keys",
  "BRAND": "google",
  "DEVICE": "husky",
  "PRODUCT": "husky",
  "API_LEVEL": 35,
  "SECURITY_PATCH": "2025-01-05",
  "DEVICE_INITIAL_SDK_INT": 34
}
```

三个一致性要求：

| 字段 | 约束 |
| --- | --- |
| `FINGERPRINT` | 必须与 `MANUFACTURER`／`MODEL`／`DEVICE`／`PRODUCT` 自洽 |
| `API_LEVEL` | 不得高于当前系统 `sdkInt`，否则与 `Build.VERSION` 矛盾 |
| `SECURITY_PATCH` | 影响 `MEETS_STRONG_INTEGRITY`，Android 13+ 需一年内 |

第三项在 [Play Integrity 与证明链](../01-检测面/07-Play-Integrity与证明链.md) 里已说明：强完整性要求「最近一年内、覆盖 OS 与 vendor 分区的安全更新」。把 `SECURITY_PATCH` 写成很新的日期但系统版本很旧，会与 `deviceAttributes.sdkVersion` 冲突。

## Keybox 配置

Keybox 是一组带证书链的密钥，用于让 Keystore 返回「由可信根签发」的证明。配置文件结构：

```xml
<?xml version="1.0"?>
<Keybox>
  <DeviceID>0123456789ABCDEF</DeviceID>
  <Key algorithm="ecdsa">
    <PrivateKey format="pem">-----BEGIN PRIVATE KEY----- ... -----END PRIVATE KEY-----</PrivateKey>
    <CertificateChain>
      <NumberOfCertificates>3</NumberOfCertificates>
      <Certificate format="pem">-----BEGIN CERTIFICATE----- ... -----END CERTIFICATE-----</Certificate>
      <Certificate format="pem">-----BEGIN CERTIFICATE----- ... -----END CERTIFICATE-----</Certificate>
      <Certificate format="pem">-----BEGIN CERTIFICATE----- ... -----END CERTIFICATE-----</Certificate>
    </CertificateChain>
  </Key>
</Keybox>
```

放置位置（TrickyStore 系）：

```sh
adb shell 'su -c "ls -l /data/adb/tricky_store/"'
# keybox.xml       证书与私钥
# target.txt       生效的包名清单
# security_patch.txt  补丁日期覆盖（部分版本）
```

`target.txt` 每行一个包名：

```text
com.example.target
com.example.payment
```

只把需要远程判据的应用列进去。全量生效会放大副作用：部分应用的密钥操作会走被替换的路径，出现签名校验失败。

## 与 DenyList 的冲突

这是最常见的「配完反而更糟」场景：

```text
DenyList 把 com.example.target 隔离
    │
    ▼
该进程看不到 /data/adb 与模块挂载
    │
    ▼
Keybox 模块注入的 Keystore 替换也随之失效
    │
    ▼
证明链回到系统默认 → 远程判据失败
```

处理方式取决于模块实现：部分方案把 Keystore 替换做在 Zygisk 层（不受挂载隔离影响），部分做在挂载层（会被隔离掉）。判断方法：

```sh
# 在目标进程内检查 Keystore 是否被替换
adb shell 'pid=$(pidof com.example.target)
nsenter -t $pid -m -- cat /proc/self/maps | grep -iE "keystore|keybox|tricky"'
```

有命中说明替换在该进程内生效；无命中说明被隔离掉了，需要把该应用从 DenyList 移出，改用别的隐藏方式。

## 证书生命周期

| 阶段 | 状态 | 影响 |
| --- | --- | --- |
| 新证书 | 可用 | 判据通过 |
| 被大量共享 | 可被聚类识别 | 服务端可能加严校验 |
| 被吊销 | 失效 | 判据立即失败 |
| 设备侧 RKP 缺失 | 可被识别 | 服务端可要求 RKP 来源 |

第四条值得展开：正常零售设备的证明链由 RKP（远程密钥配置）签发，`RootOfTrust` 里带设备唯一标识。用共享 keybox 时该标识缺失或重复，服务端可用「同一证书对应多台设备」这一事实判定异常。

因此「有效 keybox」不是稳定资源。依赖它通过检测的方案，稳定性上限就是证书的生命周期。

## 验证

用官方或第三方完整性检查应用读取判据，记录：

| 项 | 期望 |
| --- | --- |
| `deviceRecognitionVerdict` | 含 `MEETS_DEVICE_INTEGRITY` |
| 可选标签 | 含 `MEETS_BASIC_INTEGRITY`（需应用已授权） |
| `appRecognitionVerdict` | `PLAY_RECOGNIZED` |
| 强完整性 | Android 13+ 视需求 |

侧载的检查应用拿不到可选标签，这是官方行为，不是配置错误。

## 自建证明链

不依赖 GMS 时，可以自己做挑战—证明—校验，链路更短、可控性更高：

```text
服务端生成 nonce
    │
    ▼
客户端 KeyStore.generateKeyPair(带 attestation challenge)
    │
    ▼
提交 certificateChain
    │
    ▼
服务端校验：信任根 → 签名链 → challenge → RootOfTrust 字段
```

这条路径的判据强度取决于服务端校验的严格程度。实现见 [Keybox 与硬件证明](../../Keybox与硬件证明.md)，本地链校验实验用 `tools/attestation_chain_demo.py`。

## 边界

| 做了 | 得到 | 得不到 |
| --- | --- | --- |
| 指纹修复 | 属性与 native 层一致 | 可信证明链 |
| Keybox | 可信证明链 | 消除本地痕迹 |
| 两者都做 | 远程判据通过 | 本地检测仍可能命中 |
| 只做隐藏 | 本地判据消除 | 远程判据 |

远程与本地是两条独立的战线。只做一边，另一边一定还有信号。

[TrickyStore](https://github.com/5ec1cff/TrickyStore) · [PlayIntegrityFork](https://github.com/osm0sis/PlayIntegrityFork) · [Play Integrity 判据](https://developer.android.com/google/play/integrity/verdicts) · [下一篇：应用列表隐藏与HMA](06-应用列表隐藏与HMA.md)
