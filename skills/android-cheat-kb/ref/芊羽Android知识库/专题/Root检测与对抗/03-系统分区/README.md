# 系统分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：Android 13 起 `init_boot` 独立；动态分区自 Android 10 起。

28 篇正文，一个分区（族）一篇，每篇按固定十节说明：作用、内容与格式、启动链位置、验证链位置、写入与更新、槽位与动态分区、与 Root 的关系、检测信号、取证命令、故障与恢复。

## 总览

| 篇 | 分区 | 一句话职责 |
| --- | --- | --- |
| [01](01-分区全景与更新边界.md) | 全景 | 三类划分与更新边界 |
| [02](02-启动链加载顺序.md) | 启动链 | 谁先执行、谁能改谁 |
| [03](03-boot.md) | `boot` | 装内核 |
| [04](04-init_boot.md) | `init_boot` | 装通用 ramdisk（Android 13+） |
| [05](05-vendor_boot.md) | `vendor_boot` | 厂商 ramdisk、DTB、命令行 |
| [06](06-dtbo.md) | `dtbo` | 设备树叠加，硬件适配 |
| [07](07-system.md) | `system` | 框架与系统应用 |
| [08](08-system_ext.md) | `system_ext` | OEM 系统级扩展 |
| [09](09-product.md) | `product` | 产品线与区域差异 |
| [10](10-system_dlkm.md) | `system_dlkm` | GKI 内核模块 |
| [11](11-vendor.md) | `vendor` | HAL 与厂商二进制 |
| [12](12-odm.md) | `odm` | 板级定制 |
| [13](13-vendor_dlkm.md) | `vendor_dlkm` | 厂商内核模块 |
| [14](14-odm_dlkm.md) | `odm_dlkm` | ODM 内核模块 |
| [15](15-super.md) | `super` | 动态分区容器 |
| [16](16-metadata.md) | `metadata` | 加密元数据 |
| [17](17-vbmeta家族.md) | `vbmeta` 家族 | 验证启动元数据 |
| [18](18-misc.md) | `misc` | 启动命令通道 |
| [19](19-persist.md) | `persist` | 校准与 DRM，不可恢复 |
| [20](20-modem与radio.md) | `modem`／`radio` | 基带固件 |
| [21](21-efs与modemst.md) | `efs`／`modemst*` | IMEI 与网络参数 |
| [22](22-frp与devinfo.md) | `frp`／`devinfo` | 设备状态位 |
| [23](23-cache.md) | `cache` | 临时数据 |
| [24](24-userdata.md) | `userdata` | 用户数据与 `/data/adb` |
| [25](25-APEX.md) | APEX | 模块化系统组件 |
| [26](26-recovery.md) | `recovery` | 恢复环境 |
| [27](27-bootloader分区组.md) | bootloader 组 | 内核之前的代码 |
| [28](28-GPT与by-name.md) | GPT | 分区表与命名 |

## 三类划分

| 类别 | 成员 | 更新方式 |
| --- | --- | --- |
| 系统分区 | `system`、`system_ext`、`product`、`system_dlkm`、`boot`、`init_boot`、`pvmfw`、`generic_bootloader` | 随 OS |
| Vendor 分区 | `vendor`、`vendor_boot`、`vendor_dlkm`、`odm`、`odm_dlkm`、`radio`、`recovery`、`misc`、`vbmeta` | 随 OS，内容由 SoC／ODM 提供 |
| 不可更新 | `cache`、`userdata` | 不随 OS，或被用户数据覆盖 |

## 一句话记住

`boot` 管内核，`init_boot` 管 ramdisk，`system` 管框架，`vendor` 管硬件，`super` 装逻辑分区，`vbmeta` 管信任，`userdata` 管数据，`persist`／`modem`／`efs` 管身份——后三个**不要动**。

## 延伸

- 平台私有分区（高通／联发科／三星）：[03B](../03B-平台私有分区/README.md)
- AVB 与验证启动：[09](../09-AVB与验证启动/README.md)
- 各品牌 ROM 差异：[10](../10-OEM与ROM差异/README.md)

[返回专题](../README.md) · [分区全量总表](../附录-分区全量总表.md)
