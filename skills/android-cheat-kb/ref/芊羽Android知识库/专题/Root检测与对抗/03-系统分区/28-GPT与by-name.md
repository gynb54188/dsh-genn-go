# GPT 与 by-name

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：GPT 为 UEFI 标准分区表；`ueventd` 负责创建 `by-name` 符号链接。

## 作用

GPT（GUID Partition Table）是设备的分区表：记录每个分区的名字、起止扇区、类型 GUID、属性。`/dev/block/by-name/` 是 `ueventd` 依据 GPT 名字创建的符号链接，让刷写可以用名字而不是块设备号。

## 内容与格式

GPT 位于磁盘起始处的 LBA1（主表）与末尾（备份表）：

| 结构 | 位置 |
| --- | --- |
| Protective MBR | LBA0 |
| GPT Header | LBA1 |
| Partition Entries | LBA2 起 |
| Backup GPT | 磁盘末尾 |

每个分区条目包含：分区类型 GUID、唯一 GUID、起始 LBA、结束 LBA、属性、名称（UTF-16，36 字符）。

```sh
adb shell 'ls -l /dev/block/by-name/ | head -30'
adb shell 'cat /proc/partitions'
adb shell 'ls -l /dev/block/platform/*/by-name/ 2>/dev/null | head'
```

## 在启动链中的位置

bootloader 依据 GPT 找到各分区。`ueventd` 在内核启动后创建 `by-name` 链接，供 `init` 与用户态使用。

```text
bootloader → 读 GPT → 定位 boot/vbmeta
内核 → 解析分区 → ueventd 创建 /dev/block/by-name/*
init → 用 by-name 挂载
```

## 在验证链中的位置

GPT **不被** AVB 验证。改分区表不会触发校验失败，但会导致分区找不到或挂载错误。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| `sgdisk`／`parted` | 手工修改（**极高风险**） |
| 官方固件包 | 含 `gpt.bin` 或分区表镜像 |
| EDL 刷机 | 可重建 |

## 槽位与动态分区关系

A/B 设备在 GPT 中直接有 `boot_a`／`boot_b` 等条目；逻辑分区不在 GPT 中（在 `super` 元数据里）。

```sh
adb shell 'ls /dev/block/by-name/ | grep -c "_a$"'
adb shell 'ls /dev/block/by-name/ | grep -c "_b$"'
```

两者相等说明是 A/B 布局。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 刷写定位 | 靠 `by-name` 名字 |
| 刷错槽位 | 名字写错（`boot` vs `boot_a`） |
| 改分区表扩容 | 高风险，通常无必要 |

刷写时的名字规则：

```sh
# 单槽设备
fastboot flash boot boot.img

# A/B 设备：必须指定槽位
fastboot flash boot_a boot.img
fastboot flash init_boot_a init_boot.img
```

## 检测信号

| 判据 | 说明 |
| --- | --- |
| 分区数量与官方不符 | GPT 被改 |
| `by-name` 缺项 | `ueventd` 未创建或分区缺失 |
| 分区大小异常 | 被重划分 |

```sh
adb shell 'ls /dev/block/by-name/ | wc -l'
```

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/'
adb shell 'cat /proc/partitions'
adb shell 'ls -l /dev/block/platform/soc/*/by-name/ 2>/dev/null | wc -l'
```

主机侧（需 root 或读镜像）：

```sh
sgdisk -p /dev/sdX          # 打印分区表
sgdisk --backup=gpt.bak /dev/sdX
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 分区找不到 | GPT 损坏 | EDL 刷完整固件 |
| `fastboot flash` 报分区不存在 | 名字错或该机型无此分区 | 查 `by-name` 实际名字 |
| 容量异常 | 分区被重划分 | 恢复官方 GPT |
| 无法挂载 `super` | 分区表与元数据不匹配 | 刷回官方 |

## 采集脚本

知识库提供一键采集：

```sh
adb shell sh tools/dump_partition_layout.sh > layout.json
```

输出包含 `by-name` 全量清单、`lpdump`、`cmdline`、`mountinfo`，可直接归档为该机型的布局基线。这是编写 [OEM 与 ROM 差异](../10-OEM与ROM差异/README.md) 各篇的事实来源。

[GPT 规范](https://uefi.org/specifications) · [ueventd](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) · [返回系统分区](README.md)
