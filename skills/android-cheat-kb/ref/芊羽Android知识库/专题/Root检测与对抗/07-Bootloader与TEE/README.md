# Bootloader 与 TEE

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：AVB 结构细节见 [AVB 卷](../09-AVB与验证启动/README.md)，本篇聚焦锁状态与 TEE。

八篇：从 bootloader 锁的代价链，到 TEE 证明的校验口径。

| 篇 | 内容 |
| --- | --- |
| [01](01-BL锁与代价链.md) | 解锁 → 验证状态 → 远程判据的传导 |
| [02](02-AVB与vbmeta重签.md) | 自定义密钥与 `yellow` 状态 |
| [03](03-KeyMint信任链.md) | 密钥生成、证明扩展、安全级别 |
| [04](04-RKP远程密钥配置.md) | 设备唯一性与证书聚类 |
| [05](05-证明字段逐项解读.md) | `RootOfTrust`／`verifiedBootHash`／`patchLevel` |
| [06](06-证书吊销与keybox生命周期.md) | 吊销批次与失效判定 |
| [07](07-TEE侧检测面.md) | StrongBox、密钥属性 |
| [08](08-自建证明校验服务端.md) | 挑战—证明—校验实现 |

## 一句话

bootloader 管「能不能启动」，TEE 管「能不能证明」。两者共同决定远程判据的输入。

[返回专题](../README.md) · [下一篇：BL 锁与代价链](01-BL锁与代价链.md)
