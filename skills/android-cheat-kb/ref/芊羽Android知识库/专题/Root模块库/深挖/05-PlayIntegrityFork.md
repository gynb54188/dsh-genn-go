# PlayIntegrityFork

<!-- freshness -->

> **适用版本**：PlayIntegrityFork v19　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：原版 PlayIntegrityFix 已停更，本模块为其维护分支。

## 作用

通过提供一份与系统版本匹配的机型指纹（`pif.json`），让属性层与 native 层返回一致的「正版设备」信息。

## 配置

```sh
adb shell 'ls /data/adb/modules/playintegrityfix/pif.json'
adb shell 'ls /data/adb/pif.json'
```

字段：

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

## 一致性约束

| 字段 | 约束 |
| --- | --- |
| `FINGERPRINT` | 与 `MANUFACTURER`／`MODEL`／`DEVICE`／`PRODUCT` 自洽 |
| `API_LEVEL` | ≤ 当前 `sdkInt` |
| `SECURITY_PATCH` | Android 13+ 影响 `MEETS_STRONG_INTEGRITY` |

第三项最容易踩坑：把补丁写成很新，但系统版本很旧，会与 `deviceAttributes` 冲突。

## 生效验证

```sh
adb shell 'getprop ro.build.fingerprint'
adb shell 'getprop ro.product.model'
```

与 `pif.json` 一致即生效。重启后失效说明脚本没跑在正确阶段。

## 与 TrickyStore 的分工

| 模块 | 修什么 |
| --- | --- |
| PlayIntegrityFork | 属性与指纹 |
| TrickyStore | 证明链 |

只装其一：前者解决「看起来像正版」，后者解决「证明可信」。两者都装才覆盖两条判据。

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 指纹未变 | 脚本未执行 | 检查模块启用状态 |
| 部分应用异常 | 指纹与区域不符 | 换同区域机型 |
| 强完整性仍失败 | 补丁过期 | 换新指纹或更新系统 |

[返回模块库](../README.md) · [完整性修复与 Keybox 配置](../../Root检测与对抗/02-规避手法/05-完整性修复与Keybox配置.md) · [Build 指纹构造](../../Root检测与对抗/06-设备标识/02-Build指纹构造.md)
