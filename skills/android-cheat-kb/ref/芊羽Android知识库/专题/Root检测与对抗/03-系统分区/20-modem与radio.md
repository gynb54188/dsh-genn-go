# modem 与 radio 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：分区命名随平台不同，高通常见 `modem`，AOSP 文档用 `radio`。

## 作用

`modem`（AOSP 称 `radio`）装基带固件。它运行在独立的基带处理器上，负责蜂窝通信：驻网、通话、短信、数据。

没有它：设备能开机、能连 Wi-Fi，但没有信号。

## 内容与格式

裸固件镜像，无文件系统。高通平台的 `modem` 分区包含基带固件的多个段（`modem.bin`、`modem.img` 等打包形式）。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "modem|radio"'
adb shell 'getprop gsm.version.baseband'
adb shell 'getprop ro.build.expect.baseband'
```

两个属性对照可判断基带版本是否与系统匹配：

| 情况 | 含义 |
| --- | --- |
| `gsm.version.baseband` == `ro.build.expect.baseband` | 匹配 |
| 不匹配 | 基带与系统版本错配，可能无信号 |

## 在启动链中的位置

基带固件由 bootloader 或内核在早期加载到基带处理器。加载失败的表现是无基带版本、无信号。

```text
bootloader → 加载 modem 固件 → 基带处理器启动
           → 内核通过共享内存与基带通信
           → RIL 层暴露给框架
```

## 在验证链中的位置

`radio` 在 AOSP 中被列为 vendor 分区，参与 AVB（部分机型由 `vbmeta_vendor` 覆盖）。实际是否覆盖取决于 OEM 实现。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 写入非活动槽（A/B 设备 `radio_a`／`radio_b`） |
| `fastboot flash modem`／`radio` | 手工刷写 |
| 专用工具 | 部分平台需 QFIL／SP Flash Tool |

## 槽位与动态分区关系

A/B 设备为 `radio_a`／`radio_b` 或 `modem_a`／`modem_b`。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -E "radio|modem"'
adb shell 'getprop ro.boot.slot_suffix'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| Root | 不需要动基带 |
| 刷第三方 ROM | 通常保留原基带 |
| 跨区域刷机 | 基带与区域不匹配可能无信号 |

刷机后无信号的第一排查项就是基带版本是否与系统匹配。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `gsm.version.baseband` 为空 | 基带未加载 |
| 基带版本与预期不符 | 分区被替换或刷错 |
| `radio` 分区哈希异常 | 需块设备权限 |

## 查看与取证命令

```sh
adb shell 'getprop gsm.version.baseband'
adb shell 'getprop gsm.sim.operator.alpha'
adb shell 'dumpsys telephony.registry | head -20'
adb shell 'service list | grep -i phone'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 无信号、无 IMEI | 基带未加载或 `efs` 损坏 | 刷回官方基带；`efs` 需备份 |
| 有信号但无法通话 | RIL 配置错 | 检查 `vendor` 中 RIL 库 |
| 基带版本为空 | 分区损坏 | 刷回官方 `modem` |
| 频繁掉网 | 基带与系统版本错配 | 刷配套版本 |

第二条与 `vendor` 相关：RIL 库在 `vendor` 中，基带在 `modem` 中，两者需配套。

## 与 efs 的分工

| 分区 | 内容 | 丢失后果 |
| --- | --- | --- |
| `modem`／`radio` | 基带固件（可重刷） | 无信号，可恢复 |
| `efs`／`modemst*` | IMEI、网络参数（设备唯一） | 无 IMEI，**难恢复** |

这是关键区别：基带固件可以重刷，IMEI 参数只能靠备份。见 [efs 与 modemst](21-efs与modemst.md)。

[AOSP 分区：radio](https://source.android.com/docs/core/architecture/partitions) · [Telephony 架构](https://source.android.com/docs/core/connectivity) · [下一篇：efs 与 modemst](21-efs与modemst.md)
