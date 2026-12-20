# rollback index 与防回滚

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：回滚保护依赖芯片的防回滚熔丝（rollback fuse），部分机型未启用。

## 作用

`rollback_index` 防止降级到有已知漏洞的旧版本。机制：`vbmeta` 里带一个递增的版本号，bootloader 把它写入芯片的防回滚熔丝；此后拒绝加载版本号更低的镜像。

## 内容与格式

| 字段 | 位置 | 含义 |
| --- | --- | --- |
| `rollback_index` | `vbmeta` 头部 | 本镜像的版本号 |
| `rollback_index_location` | 头部／描述符 | 写入哪个熔丝槽 |
| 熔丝值 | 芯片内部 | 已记录的最高版本 |

bootloader 逻辑：

```text
if (vbmeta.rollback_index < fuse_value) → 拒绝启动
if (vbmeta.rollback_index > fuse_value) → 烧写熔丝，更新 fuse_value
```

熔丝**只能单向增加**，这是硬件特性。

## 在启动链中的位置

校验发生在 `vbmeta` 签名验证之后、分区校验之前。失败则直接拒绝启动，没有降级路径。

## 在验证链中的位置

它不验证内容，只验证「版本不倒退」。属于策略层，不是完整性层。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| OEM 构建 | 设置 `rollback_index` |
| bootloader | 首次启动时烧熔丝 |
| 用户 | 不可改（熔丝不可逆） |

## 槽位与动态分区关系

A/B 设备两槽共用同一组熔丝。这意味着**从新版本回退到旧槽会被拒绝**。

## 与 Root 的关系

| 场景 | 后果 |
| --- | --- |
| 刷入旧版官方固件 | 被拒绝（`rollback_index` 过低） |
| 刷入自制镜像（版本号照抄新版） | 可启动，但 `verifiedbootstate` 变 `orange` |
| 关闭验证 | 回滚保护仍生效（它独立于验证） |

第三条值得注意：`--disable-verification` 关的是「内容验证」，不是「版本检查」。回滚保护是独立的。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `ro.boot.rollback_index` | 部分机型暴露 |
| 无法刷入旧固件 | 回滚保护生效 |
| `vbmeta` 版本号异常高 | 人为抬高以绕过回滚 |

```sh
adb shell 'getprop | grep -i rollback'
```

## 查看与取证命令

```sh
avbtool info_image --image vbmeta.img | grep -i "Rollback Index"
avbtool info_image --image vbmeta.img | grep -i "Rollback Index Location"
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 刷旧固件报错 | 回滚保护 | 只能刷同版本或更新版本 |
| 刷自制镜像后无法启动 | 版本号低于熔丝 | 抬高 `rollback_index` 重签 |
| 降级后功能异常 | 部分分区已升级 | 全部刷回同版本 |

## 与「变砖」的关系

回滚保护是「刷机变砖」的常见原因之一，且不可逆：熔丝一旦烧高，旧固件永远刷不回去。

实践建议：

1. 升级前确认有对应版本的完整固件可回退。
2. 不要随意跨大版本降级。
3. 自制镜像时把 `rollback_index` 设为与当前固件一致，而不是更低。

## 一句话

回滚保护把「版本」也纳入信任链：不仅内容要对，版本还不能倒退。它与 AVB 内容验证互补，共同构成「只能往新走」的约束。

[AOSP 回滚保护](https://source.android.com/docs/security/features/verifiedboot/verified-boot#rollback-protection) · [avbtool](https://android.googlesource.com/platform/external/avb/) · [下一篇：avbtool 实操](07-avbtool实操.md)
