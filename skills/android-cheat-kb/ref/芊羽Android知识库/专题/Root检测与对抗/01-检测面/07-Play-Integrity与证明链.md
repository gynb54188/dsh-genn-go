# Play Integrity 与证明链

<!-- freshness -->

> **适用版本**：Play Integrity 现行判据；Android 13+ 强完整性规则　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：SafetyNet Attestation 已弃用，不在此文范围

## 判定字段

Play Integrity 返回一个加密 token，服务端解密后得到 JSON。三个字段组：

| 字段 | 内容 | 取值 |
| --- | --- | --- |
| `requestDetails` | 请求标识、时间戳、`requestHash`、包名 | 由请求方与服务端约定 |
| `appIntegrity` | 应用来源 | `PLAY_RECOGNIZED`、`UNRECOGNIZED_VERSION`、`UNEVALUATED` |
| `accountDetails` | 账号授权 | `LICENSED`、`UNLICENSED`、`UNEVALUATED` |
| `deviceIntegrity` | 设备状态 | `MEETS_*` 标签数组 |

`deviceRecognitionVerdict` 的可能值：

| 标签 | 含义 | 返回条件 |
| --- | --- | --- |
| `MEETS_DEVICE_INTEGRITY` | 在通过系统完整性检查的正版设备上运行 | 基础标签，始终评估 |
| `MEETS_VIRTUAL_INTEGRITY` | 在带 Google Play 服务的模拟器上运行，且通过系统完整性检查 | 面向 Play Games for PC |
| `MEETS_BASIC_INTEGRITY` | 通过基础系统完整性检查，bootloader 可锁可解，boot 状态可验证可不验证 | 可选标签，需在 Play Console 选择加入 |
| `MEETS_STRONG_INTEGRITY` | 正版认证设备且安全更新较新 | 可选标签，需选择加入 |

两条关键限定来自官方说明：

1. **可选标签只对「已授权应用」返回**。请求方必须是通过 Google Play 安装或更新的授权应用，否则 `MEETS_BASIC_INTEGRITY` 与 `MEETS_STRONG_INTEGRITY` 不返回。侧载应用拿不到这两个标签，与设备是否 Root 无关。
2. **`MEETS_STRONG_INTEGRITY` 的版本差异**。Android 13 及以上要求同时满足 `MEETS_DEVICE_INTEGRITY` 与「最近一年内的安全更新，且覆盖 Android OS 分区与 vendor 分区」。Android 12 及以下只要求硬件支持的启动完整性证明，不要求安全更新。因此判断强完整性时必须结合 `deviceAttributes.sdkVersion`。

## 请求流程

```text
App ──▶ IntegrityManager.prepareIntegrityToken(requestHash)
        requestHash = 服务端下发的随机串（或会话绑定值）
        │
        ▼
   加密 token（Google 签名，App 无法解析）
        │
        ▼
服务端 ──▶ Play Developer API decodeIntegrityToken
        │
        ▼
   JSON 判据 ──▶ 业务放行／降级
```

`requestHash` 必须由服务端生成并在解密后核对。它是防重放的唯一手段：没有它，攻击者可以把一台干净设备的 token 转发给任意客户端。

## 服务端校验

```python
from googleapiclient.discovery import build

def verify(package_name: str, token: str, expected_hash: str) -> dict:
    svc = build("playintegrity", "v1", credentials=CREDS)
    body = {"integrityToken": token}
    resp = svc.v1().decodeIntegrityToken(
        packageName=package_name, body=body
    ).execute()

    payload = json.loads(resp["tokenPayloadExternal"])

    if payload["requestDetails"]["requestHash"] != expected_hash:
        return {"ok": False, "reason": "hash_mismatch"}

    if payload["appIntegrity"]["appRecognitionVerdict"] != "PLAY_RECOGNIZED":
        return {"ok": False, "reason": "app_not_recognized"}

    labels = payload["deviceIntegrity"].get("deviceRecognitionVerdict", [])
    if "MEETS_DEVICE_INTEGRITY" not in labels:
        return {"ok": False, "reason": "device_failed", "labels": labels}

    sdk = payload["deviceIntegrity"].get("deviceAttributes", {}).get("sdkVersion", 0)
    if int(sdk) >= 33 and "MEETS_STRONG_INTEGRITY" not in labels:
        return {"ok": False, "reason": "strong_missing"}

    return {"ok": True, "labels": labels}
```

`deviceAttributes` 还包含 `device`、`product`、`buildBrand`、`buildDevice` 等字段，可用于识别「机型与指纹不匹配」。这些字段是软判据，官方不保证稳定性。

## 失败分支表

| 现象 | 可能原因 | 排查方向 |
| --- | --- | --- |
| `labels` 为空数组 | 设备未通过任何标签，或请求方未授权 | 检查应用是否为 Play 安装 |
| 只有 `MEETS_DEVICE_INTEGRITY` | 可选标签未选择加入，或安全更新超期 | 检查 Play Console 配置与补丁日期 |
| `MEETS_BASIC_INTEGRITY` 有、`MEETS_STRONG_INTEGRITY` 无 | 硬件证明缺失或补丁过期 | 查 `sdkVersion` 与补丁级别 |
| `appRecognitionVerdict=UNRECOGNIZED_VERSION` | 包名或签名与 Play 记录不符 | 检查重打包与签名 |
| 解密报错 | 包名不匹配、token 过期、配额超限 | 查 API 配额与 token 时效 |
| 请求超时 | 设备无网络或 GMS 不可用 | 区分「未评估」与「拒绝」 |

最后一行是实践中最常见的误判来源。国产 ROM 无 GMS 时请求直接失败，返回的是错误而不是「不通过」。业务侧必须把「无法评估」与「评估为不通过」分开处理，否则会误伤整批设备。

## 与硬件证明的关系

Play Integrity 的 `MEETS_DEVICE_INTEGRITY` 底层依赖 KeyMint 的证明链与 `RootOfTrust` 字段：

| `RootOfTrust` 字段 | 期望值 | 含义 |
| --- | --- | --- |
| `deviceLocked` | `true` | bootloader 已锁 |
| `verifiedBootState` | `Verified` | 启动链完整 |
| `verifiedBootHash` | 与官方值一致 | 启动镜像摘要 |

自建服务端时可以直接走这条路：客户端用 Keystore 生成带挑战的密钥，提交证明链，服务端校验链与扩展字段。这条路径不依赖 GMS，适合自有 App。实现细节见 [Keybox 与硬件证明](../../Keybox与硬件证明.md)。

## 判据强度

| 判据 | 被绕过的现实路径 | 说明 |
| --- | --- | --- |
| `appRecognitionVerdict` | 重打包后签名不符，必然失败 | 与 Root 无关，但常被误认为 Root 问题 |
| `MEETS_DEVICE_INTEGRITY` | 有效 keybox + 指纹修复 | 需未吊销的证书与匹配的指纹 |
| `MEETS_STRONG_INTEGRITY` | 同上，且需补丁日期达标 | 证书吊销后立即失效 |
| 自建证明链 | 同上 | 可自行加字段校验，强度更高 |

「有效 keybox」不是无限资源：证书会被批量吊销，共享证书会被聚类识别。因此远程判据的稳定性取决于证书生命周期，而不是隐藏技术。修复方案见 [完整性修复与 Keybox 配置](../02-规避手法/05-完整性修复与Keybox配置.md)。

[Play Integrity 判据](https://developer.android.com/google/play/integrity/verdicts) · [标准请求流程](https://developer.android.com/google/play/integrity/standard) · [服务端解密](https://developer.android.com/google/play/integrity/setup) · [下一篇：Hook与注入痕迹](08-Hook与注入痕迹.md)
