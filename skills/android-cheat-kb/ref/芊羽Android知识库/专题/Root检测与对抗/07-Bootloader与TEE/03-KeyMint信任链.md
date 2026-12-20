# KeyMint 信任链

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：KeyMint 自 Android 12 起取代 Keymaster。

## 作用

KeyMint 是 TEE 中的密钥服务。它能为密钥出具「证明证书链」，证明「这个密钥生成在可信环境，且设备当时处于某状态」。

## 内容与格式

| 概念 | 说明 |
| --- | --- |
| KeyMint TA | TEE 中的可信应用 |
| 证明证书链 | 叶证书 + 中间证书 + 根 |
| 证明扩展 | 设备状态、密钥属性、挑战值 |
| 安全级别 | `TrustedEnvironment`／`StrongBox`／`Software` |

```sh
adb shell 'getprop ro.hardware.keystore'
adb shell 'dumpsys keystore 2>/dev/null | head'
```

## 在启动链中的位置

TEE 在内核之前或并行初始化；KeyMint TA 随 TEE 启动。

## 在验证链中的位置

它是验证结论的「签名者」：AVB 的结论由 bootloader 写入，KeyMint 把它固化进证明扩展。

## 谁写入、谁更新

芯片厂商提供 TA；Google 定义接口。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 场景 | 影响 |
| --- | --- |
| 解锁 | `RootOfTrust.deviceLocked=false` |
| 改分区 | `verifiedBootState` 非 Verified |
| 用 keybox | 替换整条证书链 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| 安全级别为 `Software` | 无硬件支持 |
| 证明扩展缺失 | 非标准实现 |
| 证书链根不可信 | keybox 伪造 |

## 查看与取证命令

应用内生成带挑战的密钥并读取证书链，服务端校验。参考 [Keybox 与硬件证明](../../Keybox与硬件证明.md)。

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 生成密钥失败 | TA 异常 | 重启或刷回 |
| 证明链为空 | 不支持 | 换设备 |
| 校验失败 | 根不受信 | 检查信任锚 |

[返回 BL/TEE 卷](README.md) · [Keybox 与硬件证明](../../Keybox与硬件证明.md) · [下一篇：RKP 远程密钥配置](04-RKP远程密钥配置.md)

[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot) · [Android 密钥证明](https://developer.android.com/privacy-and-security/security-key-attestation)
