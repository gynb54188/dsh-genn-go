# misc 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`misc` 为 AOSP 定义的固定用途小分区，大小通常 4 KB 起。

## 作用

`misc` 是 bootloader 与 recovery 之间的命令通道。它不装文件系统，只存几十字节的命令字。

典型用途：

| 命令 | 效果 |
| --- | --- |
| `boot-recovery` | 重启进入 recovery |
| `boot-fastboot` | 重启进入 fastbootd |
| `boot-bootloader` | 重启进入 bootloader |
| OTA 状态标记 | 记录更新进度与结果 |

`adb reboot recovery` 的底层实现就是往 `misc` 写 `boot-recovery` 后重启。

## 内容与格式

裸数据，无文件系统。开头是 `bootloader_message` 结构：

| 字段 | 长度 | 含义 |
| --- | --- | --- |
| `command` | 32 字节 | 命令字 |
| `status` | 32 字节 | 状态 |
| `recovery` | 768 字节 | 传给 recovery 的参数 |
| 其余 | 保留 | 版本、时间戳等 |

```sh
adb shell 'ls -l /dev/block/by-name/misc'
adb shell 'su -c "dd if=/dev/block/by-name/misc bs=1 count=64 2>/dev/null | strings"'
```

## 在启动链中的位置

```text
重启 → bootloader 读 misc
     → 若 command=boot-recovery → 加载 recovery
     → 否则正常启动
     → 启动成功后清空 command
```

## 在验证链中的位置

`misc` **不在** AVB 覆盖范围。它是可写的命令通道，bootloader 信任其内容（因为只有特权进程能写）。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| `adb reboot recovery` | 系统写入 |
| OTA | 记录状态 |
| recovery | 清除命令 |
| `dd`（root） | 手工写入（高风险） |

## 槽位与动态分区关系

独立分区，不分槽，不在 `super` 内。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 进入 recovery 刷机 | 通过 `misc` 命令 |
| 卡在 recovery 循环 | `misc` 命令未被清除 |
| A/B 启动标志 | 部分机型在 `misc` 记录槽位切换 |

`misc` 与 Root 无直接关系，但「卡 recovery」是刷机后常见故障，原因通常是 `misc` 中的命令未被清除。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `misc` 中有残留命令 | 异常重启痕迹 |
| 无法进入 recovery | `misc` 损坏 |

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/misc'
adb shell 'su -c "dd if=/dev/block/by-name/misc bs=4096 count=1 2>/dev/null | strings | head"'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 每次重启都进 recovery | 命令未清除 | 清除 `misc` 命令或刷回 |
| 无法进入 recovery | `misc` 损坏 | 重写 `misc`（需同机型镜像） |
| OTA 反复失败 | 状态标记异常 | 清除 `misc` 后重试 |

清除命令的安全做法是通过 recovery 的「重启系统」选项，而不是手工 `dd`。

## 与其他「小分区」的区别

| 分区 | 用途 | 可否格式化 |
| --- | --- | --- |
| `misc` | 启动命令 | 不建议 |
| `persist` | 校准与 DRM | **不可** |
| `frp` | 恢复出厂保护 | 不建议 |
| `devinfo` | 设备状态位 | 不建议 |

四者都不是文件系统，都不能用 `mkfs` 处理。

[AOSP 分区：misc](https://source.android.com/docs/core/architecture/partitions) · [bootloader_message](https://android.googlesource.com/platform/bootable/recovery/+/refs/heads/main/bootloader_message/include/bootloader_message/bootloader_message.h) · [下一篇：persist](19-persist.md)
