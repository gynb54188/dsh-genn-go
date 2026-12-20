# recovery 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：无缝更新设备可把 recovery 作为 ramdisk 放进 `boot`／`init_boot`，不设独立分区。

## 作用

`recovery` 是独立的恢复环境：刷入 OTA、恢复出厂、清除数据、刷入第三方包（TWRP 等）。

两种形态：

| 形态 | 说明 |
| --- | --- |
| 独立 `recovery` 分区 | 传统方式，bootloader 可单独加载 |
| ramdisk 内 recovery | A/B 设备常见，recovery 与系统共用内核 |

## 内容与格式

boot image 格式（header + kernel + ramdisk），或独立的 recovery image。

```sh
adb shell 'ls -l /dev/block/by-name/recovery'
magiskboot unpack recovery.img
magiskboot cpio ramdisk.cpio "ls" | head
```

## 在启动链中的位置

```text
bootloader 读 misc 中的 command
    → 若为 boot-recovery → 加载 recovery 分区
    → 否则正常启动
```

recovery 启动后提供最小环境：`adb`、`busybox`、分区挂载工具。

## 在验证链中的位置

独立 `recovery` 分区通常由 `vbmeta` 覆盖（`hash` 描述符）。刷入第三方 recovery 会导致校验失败。

ramdisk 内 recovery 随 `boot`／`init_boot` 一起被覆盖。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| `fastboot flash recovery` | 手工刷写（A/B 设备通常无此分区） |
| OTA | A/B 设备不需要 recovery 分区 |

## 槽位与动态分区关系

A/B 设备通常**没有**独立 `recovery` 分区，recovery 在 `boot` 的 ramdisk 中。

```sh
adb shell 'ls /dev/block/by-name/ | grep -c recovery'
```

结果为 0 说明是 ramdisk 形态。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 刷 Magisk | 现代方式不需 recovery（用 Magisk 应用修补） |
| 刷第三方 ROM | 常用 recovery 或 fastbootd |
| 救砖 | recovery 可挂载分区删模块 |
| 隐藏 | 与隐藏无关 |

**救砖场景**：模块导致无法开机时，进 recovery 挂载 `/data` 并删除 `/data/adb/modules/<模块>` 即可恢复。

```sh
# 在 recovery 的 adb shell 中
mount /data
rm -rf /data/adb/modules/<模块id>
reboot
```

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `recovery` 分区哈希异常 | 被刷入第三方 |
| `misc` 中有残留命令 | 反复进 recovery |
| ramdisk 内 recovery 被改 | 需解包核对 |

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/recovery 2>&1'
adb shell 'getprop ro.bootmode'
adb shell 'getprop ro.boot.hardware'
```

`ro.bootmode` 为 `recovery` 说明当前从 recovery 启动。

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 无法进入 recovery | 分区损坏或 ramdisk 错误 | 刷回官方 |
| 每次重启进 recovery | `misc` 命令未清 | 清除命令 |
| recovery 无法挂载 `/data` | 加密未解锁 | 先解锁再挂载 |
| 刷入第三方后无法 OTA | 校验失败 | 刷回官方 recovery |

## 与 fastbootd 的区别

| 项 | recovery | fastbootd |
| --- | --- | --- |
| 运行位置 | 独立内核／ramdisk | 系统内用户空间 |
| 能刷逻辑分区 | 部分支持 | 是 |
| 能刷物理分区 | 是 | 否 |
| 进入方式 | `adb reboot recovery` | `adb reboot fastboot` |

两者互补：物理分区用 bootloader 的 fastboot，逻辑分区用 fastbootd。

[AOSP recovery](https://source.android.com/docs/core/architecture/partitions) · [A/B 更新](https://source.android.com/docs/core/ota/ab) · [下一篇：bootloader 分区组](27-bootloader分区组.md)
