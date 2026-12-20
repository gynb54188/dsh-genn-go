# super 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：动态分区自 Android 10 引入；Virtual A/B 自 Android 11 普及。

## 作用

`super` 是一个物理分区，内部装多个逻辑分区。它把「分区表固定」与「分区大小需可调」这两个矛盾解耦：出厂时只划分 `super` 的大小，内部布局可在 OTA 时调整。

## 内容与格式

```text
super（物理分区，常见 4–12 GB）
├── system_a       逻辑分区
├── system_ext_a
├── product_a
├── vendor_a
├── system_dlkm_a
├── vendor_dlkm_a
├── odm_a（可选）
├── system_b …（A/B 设备）
└── metadata 区（LP metadata，非 metadata 分区）
```

内部结构是 `liblp` 格式：

| 组成 | 说明 |
| --- | --- |
| Geometry | 元数据布局参数 |
| Metadata（primary + backup） | 逻辑分区表：名称、组、大小、extents |
| 数据区 | 各逻辑分区的实际内容 |

查看：

```sh
adb shell 'lpdump /dev/block/by-name/super | head -40'
adb shell 'lpdump --slot 0 /dev/block/by-name/super 2>/dev/null | grep -E "^  Name|^  Size"'
```

## 在启动链中的位置

`init` 第一阶段由 `init` 的 `dmctl` 依据 `super` 元数据创建 device-mapper 设备，随后挂载为 `/system`、`/vendor` 等。

```text
init → 读 super 元数据 → 创建 /dev/block/mapper/system_a 等
     → 挂载 → 继续启动
```

因此 `super` 损坏的表现是「所有逻辑分区同时消失」，而不是单个分区出错。

## 在验证链中的位置

`super` 本身不被 `vbmeta` 直接覆盖；被覆盖的是**内部的逻辑分区**（`system`、`vendor` 等各有描述符）。

这意味着：

| 操作 | 验证影响 |
| --- | --- |
| 改 `super` 内某个逻辑分区 | 该分区校验失败 |
| 改 `super` 元数据（如改大小） | 逻辑分区内容不变则校验仍通过 |
| 重建 `super` | 取决于是否保持各分区字节一致 |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 写入非活动槽的逻辑分区 |
| `fastbootd` | 刷写逻辑分区（**不是 bootloader 的 fastboot**） |
| `lpmake`／`lpunpack` | 主机侧重建 |

关键区别：

```sh
adb reboot bootloader          # bootloader 模式，不能刷逻辑分区
adb reboot fastboot            # fastbootd 模式，可以刷
fastboot getvar is-userspace   # 应返回 yes
```

## 槽位与动态分区关系

`super` 内同时容纳 `_a` 与 `_b` 两套逻辑分区（A/B 设备）。`super` 本身不分槽。

```sh
adb shell 'getprop ro.boot.slot_suffix'
adb shell 'lpdump | grep -E "_a$|_b$" | head'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| Magisk 模块 | 不写 `super`，只在挂载视图叠加 |
| 改系统应用 | 需改 `super` 内 `system`，破坏验证 |
| Virtual A/B | OTA 用 snapshot，Root 在新槽需重做 |

Virtual A/B 的细节见 [AVB 与验证启动](../09-AVB与验证启动/README.md) 的 Virtual A/B 篇。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| 逻辑分区大小与官方不符 | `lpdump` 对比 |
| `super` 元数据版本异常 | 非常规重建痕迹 |
| 逻辑分区哈希异常 | 需块设备权限 |

```sh
adb shell 'lpdump 2>/dev/null | grep -c "Name:"'
adb shell 'df -h /system /vendor /product'
```

## 查看与取证命令

```sh
# 主机侧解包
lpunpack super.img out/
ls -l out/

# 设备侧
adb shell 'lpdump /dev/block/by-name/super | head -60'
adb shell 'ls -l /dev/block/mapper/'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 所有分区同时不可用 | `super` 元数据损坏 | 刷回官方 `super` |
| 单分区挂载失败 | 该逻辑分区损坏 | 单独刷该分区 |
| `fastboot flash system` 报错 | 在 bootloader 而非 fastbootd | `adb reboot fastboot` |
| 空间不足无法 OTA | 逻辑分区组大小不合理 | 重建 `super`（高风险） |

重建 `super` 需精确匹配设备的 `lpdump` 参数，否则刷入后无法挂载。非 ROM 定制场景不建议手工重建。

[动态分区](https://source.android.com/docs/core/ota/dynamic_partitions) · [lpunpack/lpmake](https://android.googlesource.com/platform/system/core/+/refs/heads/main/fs_mgr/liblp/) · [下一篇：metadata](16-metadata.md)
