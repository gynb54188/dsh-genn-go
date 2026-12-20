# TEE 侧检测面

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：StrongBox 为独立安全芯片，非所有机型具备。

## 作用

TEE 不只是「出具证明」，它本身也能成为判据：安全级别、密钥属性、StrongBox 可用性。

## 内容与格式

| 检测面 | 判据 |
| --- | --- |
| 安全级别 | `TrustedEnvironment`／`StrongBox`／`Software` |
| 密钥属性 | 是否硬件支持、是否可导出 |
| StrongBox | 是否存在独立芯片 |
| 证明能力 | 是否支持 attestation |

```kotlin
val kgp = KeyGenParameterSpec.Builder("k", PURPOSE_SIGN)
    .setIsStrongBoxBacked(true)
    .build()
```

若设备无 StrongBox，生成会抛异常——这本身就是判据。

## 在启动链中的位置

TEE 随芯片启动，早于 Android。

## 在验证链中的位置

安全级别决定证明的可信度上限。

## 谁写入、谁更新

芯片厂商。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 场景 | 影响 |
| --- | --- |
| 解锁 | 证明中 `deviceLocked=false` |
| 软件级 TEE | 证明可信度低 |
| 无 StrongBox | 无法要求最高级别 |

## 检测信号

| 判据 | 强度 |
| --- | --- |
| `SecurityLevel=Software` | 高（说明无硬件证明） |
| StrongBox 不可用 | 中（机型差异，需白名单） |
| 密钥不可导出 | 正常 |

## 查看与取证命令

```sh
adb shell 'getprop ro.hardware.strongbox 2>/dev/null'
adb shell 'dumpsys keystore | grep -i strongbox'
```

应用内通过 `KeyInfo.getSecurityLevel()` 读取。

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| StrongBox 生成失败 | 机型不支持 | 降级到 TEE |
| 安全级别为软件 | 无 TEE | 记录，降级判据 |

## 结论

TEE 侧判据的价值在于「区分有无硬件证明」。它不是 Root 判据，但决定了「远程判据能有多硬」。

[返回 BL/TEE 卷](README.md) · [KeyMint 信任链](03-KeyMint信任链.md) · [下一篇：自建证明校验服务端](08-自建证明校验服务端.md)

[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot) · [Android 密钥证明](https://developer.android.com/privacy-and-security/security-key-attestation)
