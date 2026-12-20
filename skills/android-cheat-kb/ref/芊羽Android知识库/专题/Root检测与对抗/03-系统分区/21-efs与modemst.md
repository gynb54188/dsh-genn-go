# efs 与 modemst

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：分区命名随平台不同：高通 `modemst1`／`modemst2`／`fsg`，三星 `efs`／`sec_efs`。

## 作用

这组分区存**设备唯一**的通信参数：IMEI、MEID、网络校准、运营商配置。它们不是固件，而是「这台设备在网络中的身份」。

| 分区 | 内容 |
| --- | --- |
| `efs`（三星／部分高通） | IMEI、蓝牙/Wi-Fi MAC、网络参数 |
| `modemst1`／`modemst2` | 基带持久化数据（高通双备份） |
| `fsg` | 基带文件系统（Golden copy） |
| `fsc` | 基带文件系统缓存 |
| `sec_efs` | 加密的 efs（三星） |

## 内容与格式

ext4 或裸数据，通常不挂载到常规路径。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "efs|modemst|fsg|fsc"'
```

部分机型可通过 root 挂载查看：

```sh
adb shell 'su -c "mkdir -p /mnt/efs && mount -t ext4 /dev/block/by-name/efs /mnt/efs"'
adb shell 'su -c "ls /mnt/efs"'
adb shell 'su -c "umount /mnt/efs"'
```

## 在启动链中的位置

基带处理器启动时读取这些分区，恢复 IMEI 与网络配置。读取失败的表现是「无 IMEI、无法注册网络」。

## 在验证链中的位置

**不在** AVB 覆盖范围。这是可写分区，因此也是「改 IMEI」类操作的目标——但那是违法行为，且会导致设备无法入网。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 写入唯一参数 |
| 维修 | 专用工具（需授权） |
| OTA | 不动 |
| 用户 | **不应写** |

## 槽位与动态分区关系

独立分区，不分槽。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| Root | 不需要动 |
| 备份 | **必须做**，且要在任何刷机前 |
| 恢复 | 只能从备份还原 |

`modemst1`／`modemst2` 是双备份关系：一个损坏时另一个可恢复。这是平台设计的容错。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| IMEI 为空或异常 | 分区损坏或被改 |
| IMEI 与机身标签不符 | 被改写 |
| 蓝牙/Wi-Fi MAC 为默认值 | 参数丢失 |

```sh
adb shell 'getprop persist.radio.imei'      # 部分机型不可读
adb shell 'dumpsys iphonesubinfo 2>/dev/null | head'
adb shell 'settings get secure android_id'
```

普通应用读不到 IMEI（Android 10 起限制），这类判据主要面向系统侧取证。

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "efs|modemst|fsg|fsc"'
adb shell 'getprop | grep -iE "imei|meid|radio"'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 无 IMEI | `efs`／`modemst` 损坏 | 从备份还原 |
| 有 IMEI 但无法注册网络 | 网络校准丢失 | 同上 |
| Wi-Fi MAC 为 `02:00:00:00:00:00` | MAC 参数丢失 | 同上 |
| 双卡只识别一张 | 副卡参数损坏 | 同上 |

**没有备份就没有恢复手段。** 这是刷机教程反复强调「先备份 efs」的原因。

## 备份方法

```sh
# 逐分区备份（需 root）
for p in efs modemst1 modemst2 fsg fsc; do
  adb shell "su -c 'dd if=/dev/block/by-name/$p of=/sdcard/$p.img 2>/dev/null'"
  adb pull /sdcard/$p.img
done
```

备份文件应离线保存，不要放在会被清除的目录。恢复时反向操作，且必须确认分区名与机型匹配——把别的机型的 `efs` 写进来会导致更严重的后果。

## 与其他分区的关系

| 分区 | 可重刷 | 唯一性 |
| --- | --- | --- |
| `modem`／`radio` | 可以 | 通用固件 |
| `efs`／`modemst*` | 不可以 | 设备唯一 |
| `persist` | 不可以 | 设备唯一（校准） |

三者都在「动手前必须备份」的清单里，但只有第一个能靠官方固件恢复。

[AOSP 分区总览](https://source.android.com/docs/core/architecture/partitions) · [Telephony](https://source.android.com/docs/core/connectivity) · [下一篇：frp 与 devinfo](22-frp与devinfo.md)
