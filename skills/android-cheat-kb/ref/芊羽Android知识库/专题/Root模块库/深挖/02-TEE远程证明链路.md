# TEE 远程证明链路（TEE RS）

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：本篇把「TEE 侧证明」与「远程服务侧校验」作为一条完整链路描述。

## 作用

TEE RS 指证明链的服务端一侧：设备用 TEE 生成证明，服务端校验并给出结论。理解这条链路，才能判断某个模块「修的是哪一段」。

## 链路分段

```text
① 设备侧：KeyMint 生成密钥 + 证明扩展
② 传输：证书链提交给服务端
③ 服务端：链校验（信任根 → 签名 → 有效期）
④ 服务端：字段校验（nonce、RootOfTrust、patchLevel）
⑤ 服务端：统计校验（聚类、频率、环境一致性）
⑥ 结论：放行 / 降级 / 拒绝
```

| 段 | 谁控制 | 模块能否影响 |
| --- | --- | --- |
| ① | TEE | 仅通过 keybox 替换 |
| ② | 客户端 | 否 |
| ③ | 服务端 | 否 |
| ④ | 服务端 | 否 |
| ⑤ | 服务端 | 否 |

**结论**：模块只能影响 ①，其余五段都在对方手里。这决定了「修证明」的天花板。

## 设备侧实现要点

```kotlin
val spec = KeyGenParameterSpec.Builder("attest", PURPOSE_SIGN)
    .setAttestationChallenge(nonce)
    .setDigests(DIGEST_SHA256)
    .build()
keyStore.generateKeyPair("attest", spec)
val chain = keyStore.getCertificateChain("attest")
```

`nonce` 必须来自服务端且一次性。否则可被重放。

## 服务端校验要点

| 项 | 检查 |
| --- | --- |
| 链完整性 | 叶 → 中间 → 根 |
| 信任根 | 是否为已知根（Google／厂商） |
| 有效期 | `notBefore` ≤ now ≤ `notAfter` |
| 吊销 | OCSP／CRL |
| nonce | 与会话绑定值一致 |
| `RootOfTrust` | `deviceLocked`、`verifiedBootState`、`verifiedBootHash` |
| 安全级别 | 非 `Software` |

## 与模块的关系

| 模块 | 影响段 |
| --- | --- |
| TrickyStore | ①（替换证书链） |
| PlayIntegrityFork | 属性层（影响 ④ 的字段一致性） |
| SUSFS | 不影响本链路 |
| 隐藏类模块 | 不影响本链路 |

## 故障定位

| 现象 | 段 | 排查 |
| --- | --- | --- |
| 链校验失败 | ③ | 根不受信／链截断 |
| nonce 不符 | ④ | 重放或缓存 |
| `deviceLocked=false` | ④ | 已解锁 |
| 哈希不在白名单 | ④ | 非官方镜像 |
| 通过但被限流 | ⑤ | 聚类命中 |

## 结论

TEE RS 是「对方的主场」。设备侧唯一可动的是 ①，且依赖证书有效性。把稳定性寄托在共享证书上，本质是把控制权交给吊销节奏。

[返回模块库](../README.md) · [自建证明校验服务端](../../Root检测与对抗/07-Bootloader与TEE/08-自建证明校验服务端.md) · [证明字段逐项解读](../../Root检测与对抗/07-Bootloader与TEE/05-证明字段逐项解读.md)
