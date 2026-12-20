# dtbo 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`dtbo` 随 Treble 设备普及；部分机型把 DTB 放在 `vendor_boot` 内，`dtbo` 只存叠加层。

## 作用

`dtbo` 装设备树叠加层（Device Tree Blob Overlay）。它让同一个 SoC 平台适配不同硬件配置：屏幕型号、摄像头模组、内存大小、指纹方案等。

设备树描述「硬件长什么样」，内核据此加载对应驱动。叠加层机制允许基础 DTB 不变，只替换差异部分。

## 内容与格式

`dtbo.img` 是 Android DTBO image 格式：

| 字段 | 含义 |
| --- | --- |
| `magic` | `DT_TABLE_MAGIC` |
| `total_size` | 总长度 |
| `header_size` | 头部长度 |
| `dt_entry_size` | 单个条目长度 |
| `dt_entry_count` | 条目数 |
| `dt_entries_offset` | 条目表偏移 |
| `page_size` | 页大小 |
| `version` | 版本 |

每个条目包含 DTB 的大小与偏移。解包：

```sh
mkdtimg dump dtbo.img -b out/       # AOSP 工具，导出各 DTB
dtc -I dtb -O dts -o out.dts out/0.dtb   # 反编译为文本
```

## 在启动链中的位置

```text
bootloader 加载 dtbo 并传给内核
    ↓ 内核在早期解析 DTB，识别硬件
    ↓ 按 compatible 字符串匹配驱动
```

若 `dtbo` 与硬件不符，内核可能加载错误的驱动，表现为屏幕不亮、触摸失效、摄像头不可用。

## 在验证链中的位置

`vbmeta` 用 `hash` 描述符覆盖 `dtbo`（部分机型由 `vbmeta_vendor` 覆盖）。改动即校验失败。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | bootloader 烧写 |
| OTA | 写入非活动槽 |
| `fastboot flash dtbo` | 手工刷写，A/B 需 `dtbo_a`／`dtbo_b` |

`dtbo` 通常不随系统更新变化，只在硬件配置变更时更新。

## 槽位与动态分区关系

A/B 设备有 `dtbo_a`／`dtbo_b`。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep dtbo'
```

部分新机型把 DTB 直接放进 `vendor_boot`，此时 `dtbo` 可能不存在或为空。

## 与 Root 的关系

`dtbo` 与 Root 无直接关系。但在以下场景会被触及：

| 场景 | 原因 |
| --- | --- |
| 刷入第三方内核 | 内核可能要求配套 DTB |
| 移植其他机型 ROM | 硬件描述不同，需替换 |
| 修改硬件参数（超频、改屏幕刷新率） | 改 DTS 后重编译 |

误刷 `dtbo` 是「刷机后黑屏」的常见原因之一。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `dtbo` 哈希不匹配 | 需块设备权限 |
| `/proc/device-tree/model` 与机型不符 | 交叉验证 |
| 硬件能力异常（传感器数量、摄像头参数） | 见 [硬件指纹](../06-设备标识/04-硬件指纹.md) |

```sh
adb shell 'cat /proc/device-tree/model'
adb shell 'cat /proc/device-tree/compatible | tr "\0" "\n"'
```

`compatible` 字符串包含 SoC 与板级标识，与 `ro.board.platform` 对照。

## 查看与取证命令

```sh
# 备份
adb shell 'su -c "dd if=/dev/block/by-name/dtbo$(getprop ro.boot.slot_suffix) of=/sdcard/dtbo.img"'
adb pull /sdcard/dtbo.img

# 结构
mkdtimg dump dtbo.img | head -20
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 黑屏但能进 fastboot | DTB 与屏幕不匹配 | 刷回官方 `dtbo` |
| 触摸无响应 | 触摸节点错误 | 同上 |
| 摄像头不可用 | 模组描述不符 | 同上 |
| 无法开机 | DTB 损坏 | 同上 |

恢复前提是有备份或能拿到同版本官方固件。`dtbo` 通常包含在官方固件包的 `images/` 目录中。

[AOSP 设备树叠加](https://source.android.com/docs/core/architecture/dto) · [mkdtimg](https://android.googlesource.com/platform/system/libufdt/) · [下一篇：system](07-system.md)
