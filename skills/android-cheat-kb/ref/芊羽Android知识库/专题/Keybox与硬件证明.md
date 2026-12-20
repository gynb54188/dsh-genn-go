# Keybox、KeyMint 与 Android 硬件密钥证明

在 Android 讨论中，Keybox 常指设备证明的密钥与证书配置材料。开发前先判断手上的对象是可公开验证的证书链、工厂配置资料，还是 Android App 在 Keystore 中创建的业务密钥。App 开发通常从 `AndroidKeyStore` 的密钥生成和证明挑战流程入手。参考 [硬件支持的 Keystore](https://source.android.com/docs/security/features/keystore) 和 [Android 密钥证明格式](https://source.android.com/docs/security/features/keystore/attestation)。

| 对象 | 用途 | 一手资料 |
| --- | --- | --- |
| Android Keystore 与 KeyMint | App 使用 Keystore 管理自身密钥，平台按实现与配置在相应安全级别执行密钥操作。 | [Keystore 系统](https://developer.android.com/privacy-and-security/keystore) · [KeyMint 接口](https://android.googlesource.com/platform/hardware/interfaces/+/refs/heads/main/security/keymint/) |
| RKP（Remote Key Provisioning） | 提供远程配置的证明材料。按设备和平台版本确认实现及其信任根。 | [AOSP RKP](https://source.android.com/docs/core/ota/modular-system/remote-key-provisioning) |
| 硬件密钥证明证书链 | 服务端使用已配置的信任锚验证签名链和附带的 Android 证明扩展。 | [官方验证步骤](https://developer.android.com/privacy-and-security/security-key-attestation) |
| 证书状态 | 验证时检查官方指定的证书吊销状态，信任根按官方资料维护。 | [证明证书吊销状态](https://developer.android.com/privacy-and-security/security-key-attestation#certificate_status) |

## App 与服务端的验证路径

1. 服务端为本次请求签发随机挑战，并记录请求关联、过期时间和使用状态。
2. 客户端按项目需求使用 Keystore 和挑战值生成密钥，向服务器提交公开的证明链。
3. 服务端使用验证库检查受信任根、签名链、有效期与吊销状态。从链的根端查找第一个证明扩展并核对挑战值。按业务规则评估安全级别、应用身份和 `RootOfTrust` 等字段。参考 [Android 官方 Kotlin 验证库](https://github.com/android/keyattestation)。
4. 测试条件包括合规链、错误根、挑战不匹配、过期及吊销。适用的信任根、工厂证明证书的有效期规则及 RKP 的配置差异以官方说明为准。参考 [Android 硬件密钥证明验证](https://developer.android.com/privacy-and-security/security-key-attestation)。

## 本地信任锚实验

从知识库根目录运行下方命令。需要 Python 3.10+ 和 PATH 中的 OpenSSL 3。

```powershell
python tools/attestation_chain_demo.py
```

脚本在临时目录新建两个本地 CA 和一个由本地测试 CA 签发的叶证书。先以签发该证书的 CA 建立信任，再以另一个 CA 重测。预期第一条校验成功、第二条返回签发者无法找到。它覆盖基础 X.509 链校验。Android 证明扩展、挑战值、硬件安全级别与吊销适用上节的单独测试。实验仅生成供本地链测试的临时密钥。参考 [OpenSSL verify](https://docs.openssl.org/3.0/man1/openssl-verify/) 和 [实验脚本](../tools/attestation_chain_demo.py)。

[返回首页](../README.md)
