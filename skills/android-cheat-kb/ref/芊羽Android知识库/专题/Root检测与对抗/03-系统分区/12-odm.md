# odm 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`odm` 为可选分区，多见于同一 SoC 供多个 ODM 生产的机型。

## 作用

`odm` 装 ODM（原始设计制造商）对 SoC BSP 的定制：板级驱动、ODM 私有 HAL、区域化配置。它让同一个 `vendor` 镜像服务多个硬件 SKU。

三层关系：

```text
system（AOSP 框架）
   ↓ VINTF
vendor（SoC 适配，一个平台一份）
   ↓
odm（板级定制，一个 SKU 一份）
```

## 内容与格式

| 路径 | 内容 |
| --- | --- |
| `/odm/bin/hw/` | ODM 私有 HAL 服务 |
| `/odm/lib64/hw/` | ODM HAL 库 |
| `/odm/etc/` | ODM 配置、`init` 脚本、VINTF 片段 |
| `/odm/firmware/` | 板级固件 |

```sh
adb shell 'ls /odm/bin/hw 2>/dev/null'
adb shell 'ls /odm/etc 2>/dev/null'
adb shell 'mount | grep odm'
```

部分机型没有独立 `odm` 分区，内容合并在 `vendor` 中。此时 `/odm` 可能是一个符号链接或不存在。

## 在启动链中的位置

与 `vendor` 同时挂载。`init` 会加载 `/odm/etc/init/*.rc`，ODM HAL 服务随后注册。

## 在验证链中的位置

由 `vbmeta` 或 `vbmeta_vendor` 覆盖，用 `hashtree`。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 随系统更新 |

`odm` 通常不单独更新，因为它与具体硬件绑定。

## 槽位与动态分区关系

若存在，位于 `super` 内，A/B 设备为 `odm_a`／`odm_b`。

```sh
adb shell 'ls -l /dev/block/mapper/ | grep odm'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 模块叠加 | 可 overlay，但意义有限 |
| 替换 ODM HAL | 高风险，通常无必要 |
| 区域化检测组件 | 部分 OEM 把风控放这里 |

对 Root 隐藏而言，`odm` 不是主战场。它更常见于「某机型特有硬件不工作」的排查。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/odm` 出现 overlay | 罕见，属异常 |
| ODM HAL 缺失 | 硬件功能异常 |
| `ro.odm.build.fingerprint` 异常 | 分区被替换 |

```sh
adb shell 'getprop ro.odm.build.fingerprint'
```

## 查看与取证命令

```sh
adb shell 'ls -la /odm 2>&1 | head'
adb shell 'cat /odm/etc/vintf/manifest.xml 2>/dev/null | head -20'
adb shell 'dumpsys -l | grep -i odm'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 特定硬件不工作 | ODM HAL 缺失或版本错 | 刷回官方 `odm` |
| 开机服务报错 | `init` 脚本错误 | 同上 |
| 区域功能异常 | 区域配置缺失 | 同上 |

## 与 vendor 的边界判断

| 判断依据 | 归属 |
| --- | --- |
| SoC 平台通用 | `vendor` |
| 板级/机型特有 | `odm` |
| 内核模块（平台） | `vendor_dlkm` |
| 内核模块（板级） | `odm_dlkm` |

判断错会导致 OTA 冲突：同一文件出现在 `vendor` 与 `odm` 中，构建系统会报重复定义。

[AOSP ODM 分区](https://source.android.com/docs/core/architecture/partitions) · [VINTF](https://source.android.com/docs/core/architecture/vintf) · [下一篇：vendor_dlkm](13-vendor_dlkm.md)
