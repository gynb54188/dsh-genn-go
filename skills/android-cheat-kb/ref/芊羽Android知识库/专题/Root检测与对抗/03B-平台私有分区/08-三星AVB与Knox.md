# 三星 AVB 与 Knox

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：Knox 熔断为硬件级（e-fuse），解锁即触发，不可逆。

## 作用

三星在标准 AVB 之上加了一层 Knox：解锁 bootloader 会烧断电子熔丝（e-fuse），永久标记设备为「已篡改」。这不是软件标志，是硬件状态。

## 内容与格式

三层结构：

| 层 | 机制 | 可逆 |
| --- | --- | --- |
| AVB 2.0 | `vbmeta` 签名与哈希 | 可（刷回官方） |
| 解锁标记 | bootloader 状态 | 部分可复位 |
| Knox 熔断 | e-fuse（`warranty_bit`） | **不可逆** |

Knox 相关属性：

```sh
adb shell 'getprop ro.boot.warranty_bit'
adb shell 'getprop ro.warranty_bit'
adb shell 'getprop ro.security.vaultkeeper.feature'
adb shell 'getprop ro.boot.verifiedbootstate'
```

| 属性 | 含义 |
| --- | --- |
| `ro.boot.warranty_bit=1` | 熔断已触发 |
| `ro.security.vaultkeeper.feature` | VaultKeeper 状态（部分机型） |

## 在启动链中的位置

熔断发生在解锁确认时（下载模式长按音量上）。之后每次启动 bootloader 都会读到熔断状态并写入 `androidboot.warranty_bit`。

## 在验证链中的位置

Knox 不影响 AVB 校验，但影响依赖它的服务：

| 服务 | 熔断后 |
| --- | --- |
| Samsung Pay | 不可用 |
| Secure Folder | 不可用 |
| Samsung Pass | 不可用 |
| 部分银行应用 | 拒绝运行 |
| OTA | 仍可用（官方固件） |

## 谁写入、谁更新

熔丝由硬件烧写，软件无法复位。

## 槽位与动态分区关系

与槽位无关。

## 与 Root 的关系

| 目标 | 代价 |
| --- | --- |
| Root | 必须解锁 → 熔断 |
| 保留 Knox | 不能解锁 → 不能 Root |
| 两者兼得 | 不存在 |

这是三星机型的根本约束：**Root 与 Knox 服务互斥**。

## 检测信号

| 判据 | 权重 | 说明 |
| --- | --- | --- |
| `ro.boot.warranty_bit=1` | 最高 | 硬件熔断 |
| `ro.boot.verifiedbootstate` 非 `green` | 高 | 解锁或校验失败 |
| Knox 相关属性异常 | 高 | 服务不可用 |

对检测方而言，三星机型的判定极其简单：读一个硬件标志即可。

## 查看与取证命令

```sh
adb shell 'getprop | grep -iE "warranty|knox|vaultkeeper"'
adb shell 'getprop ro.boot.verifiedbootstate'
adb shell 'dumpsys | grep -i knox | head'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| Samsung Pay 报错 | 熔断 | 不可恢复 |
| Secure Folder 无法创建 | 熔断 | 不可恢复 |
| 银行应用拒绝运行 | 检测到熔断 | 不可恢复 |
| 想恢复 Knox | 需换主板 | 硬件更换 |

## 与其他平台的对比

| 平台 | 解锁标记 | 可逆性 |
| --- | --- | --- |
| 三星 | Knox e-fuse | 不可逆 |
| 高通 | `devinfo` | 部分可复位 |
| 联发科 | `seccfg` | 部分可复位 |
| Google Pixel | `devinfo` + AVB | 可复位（重新上锁） |

三星是唯一把「解锁」变成不可逆硬件事件的 mainstream 厂商。这也是三星机型在 Root 社区讨论中「代价最高」的原因。

[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot) · [三星 Knox](https://developer.samsung.com/knox) · [下一篇：跨平台对照表](09-跨平台对照表.md)
