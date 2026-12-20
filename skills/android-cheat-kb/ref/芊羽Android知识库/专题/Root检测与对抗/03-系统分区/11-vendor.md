# vendor 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：Treble 起 `vendor` 与 `system` 通过 VINTF 稳定接口通信。

## 作用

`vendor` 装所有「厂商特定、不足以放进 AOSP」的二进制：HAL 实现、固件、厂商库、厂商服务。它是「硬件能不能用」的答案所在。

## 内容与格式

| 路径 | 内容 |
| --- | --- |
| `/vendor/bin/hw/` | HAL 服务可执行文件 |
| `/vendor/lib64/hw/` | HAL 实现库（`.so`） |
| `/vendor/etc/vintf/manifest.xml` | 声明的 HAL 接口与版本 |
| `/vendor/etc/vintf/compatibility_matrix.xml` | 兼容矩阵 |
| `/vendor/etc/init/` | vendor 侧 `init` 脚本 |
| `/vendor/firmware/` | 固件文件 |
| `/vendor/lib64/` | 厂商共享库 |

```sh
adb shell 'ls /vendor/bin/hw | head'
adb shell 'ls /vendor/lib64/hw | head'
adb shell 'cat /vendor/etc/vintf/manifest.xml | head -30'
```

## 在启动链中的位置

`init` 挂载 `vendor` 后，按 `/vendor/etc/init/*.rc` 启动 HAL 服务。`servicemanager` 注册这些服务，框架通过 Binder 调用。

```text
init → 启动 vendor 服务（keymaster、fingerprint、camera...）
     → servicemanager 注册
     → system_server 通过 VINTF 查找并绑定
```

## 在验证链中的位置

`vbmeta` 用 `hashtree` 覆盖；部分机型由 `vbmeta_vendor` 单独覆盖。

| 情况 | 结果 |
| --- | --- |
| 原样 | `green` |
| 被改 | 校验失败或 `orange` |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 随系统更新（由 OEM 提供内容） |
| `fastbootd` | 逻辑分区刷写 |

## 槽位与动态分区关系

位于 `super` 内，A/B 设备为 `vendor_a`／`vendor_b`。

```sh
adb shell 'ls -l /dev/block/mapper/ | grep -w vendor'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 模块叠加 | 可 overlay 到 `/vendor`，痕迹同 `system` |
| 替换 HAL | 可绕过某些硬件级校验（如指纹、DRM） |
| KernelSU LKM | 模块可能放 `vendor_dlkm` 而非 `vendor` |

替换 `/vendor/bin/hw/` 下的服务是高风险操作：刷错直接导致硬件不可用，且难以恢复。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/vendor` 出现 overlay | 模块叠加 |
| HAL 服务被替换 | 哈希与基线不符 |
| `ro.vendor.build.fingerprint` 与系统不符 | 分区被单独替换 |
| `lsmod` 多出模块 | 见 `vendor_dlkm` |

```sh
adb shell 'getprop ro.vendor.build.fingerprint'
adb shell 'getprop ro.build.fingerprint'
adb shell 'cat /proc/self/mountinfo | grep " /vendor "'
```

## 查看与取证命令

```sh
adb shell 'cat /vendor/etc/vintf/manifest.xml' | head -40
adb shell 'dumpsys -l | grep -i vendor'
adb shell 'service list | wc -l'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 相机/指纹失效 | HAL 服务被替换或缺失 | 刷回官方 `vendor` |
| 开机卡住 | vendor 服务启动失败 | 同上 |
| 无信号 | 与 `modem` 配合出错 | 检查 `modem` 与 `radio` |
| VINTF 不匹配 | `vendor` 与 `system` 版本错配 | 刷配套版本 |

VINTF 不匹配是「刷了不同版本 ROM 导致无法开机」的机制层原因：框架要求的接口版本高于 `vendor` 提供的版本。

## 与 OEM 差异的关系

`vendor` 由 SoC 厂商 + OEM 共同提供，是机型差异最大的分区之一。跨机型对比 `vendor` 意义不大，跨版本对比同机型 `vendor` 指纹才有意义。

各平台的 `vendor` 差异见 [平台私有分区](../03B-平台私有分区/README.md)。

[AOSP 分区：vendor](https://source.android.com/docs/core/architecture/partitions) · [VINTF](https://source.android.com/docs/core/architecture/vintf) · [HAL](https://source.android.com/docs/core/architecture/hal) · [下一篇：odm](12-odm.md)
