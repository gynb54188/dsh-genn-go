# /dev 与 /dev/block

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`by-name` 链接由 `ueventd` 依据 GPT 分区名创建。

## 作用

`/dev` 是设备节点目录（`devtmpfs`）。`/dev/block` 下是块设备，`by-name` 子目录把分区名映射为设备路径——这是所有刷写与取证命令的基础。

## 内容与格式

| 路径 | 内容 |
| --- | --- |
| `/dev/block/by-name/<分区>` | 分区名 → 块设备链接 |
| `/dev/block/by-num/<序号>` | 序号 → 块设备 |
| `/dev/block/platform/*/by-name` | 平台路径下的同名链接 |
| `/dev/block/mmcblk0p*` | eMMC／UFS 分区节点 |
| `/dev/block/dm-*` | device-mapper 设备（逻辑分区、verity） |
| `/dev/block/loop*` | loop 设备（APEX） |
| `/dev/block/zram*` | 压缩内存块设备（swap） |
| `/dev/__properties__` | 属性共享内存 |
| `/dev/null`、`/dev/zero`、`/dev/random` | 标准设备 |
| `/dev/binder`、`/dev/hwbinder`、`/dev/vndbinder` | Binder 设备 |
| `/dev/ashmem` | 匿名共享内存 |
| `/dev/socket/` | 本地套接字（含 `magiskd` 的 socket） |
| `/dev/ptmx`、`/dev/tty` | 终端 |

## 在启动链中的位置

内核挂载 `devtmpfs`，`ueventd` 处理内核事件并创建 `by-name` 等链接，早于 `init` 第二阶段。

## 在验证链中的位置

`dm-verity` 的映射设备出现在 `/dev/block/dm-*`。

## 谁写入、谁更新

内核 + `ueventd`。

## 槽位与动态分区关系

`by-name` 中直接体现槽位后缀（`boot_a`／`boot_b`）。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 读分区做取证 | `dd if=/dev/block/by-name/<分区>` |
| Magisk socket | `/dev/socket/magisk_*` |
| verity 映射 | `/dev/block/dm-*` |
| 逻辑分区 | `/dev/block/mapper/*` |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/dev/socket` 出现框架 socket | 高（需权限查看） |
| `/dev/block` 权限异常 | 低 |

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name | head -30'
adb shell 'ls /dev/block | head'
adb shell 'ls /dev/block/mapper'
adb shell 'ls /dev/socket 2>&1 | head'
```

## 故障表现与恢复

| 现象 | 原因 |
| --- | --- |
| `by-name` 为空 | `ueventd` 未创建或路径不同 |
| 分区节点缺失 | GPT 损坏 |
| 权限拒绝 | SELinux |

## 读取分区的注意事项

```sh
# 只读方式取证（不要写）
adb shell 'su -c "dd if=/dev/block/by-name/persist of=/sdcard/persist.img bs=4096 2>/dev/null"'
```

写操作（`of=/dev/block/...`）风险极高，除明确知道后果外不要执行。

[ueventd](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) · [Linux devtmpfs](https://man7.org/linux/man-pages/man5/tmpfs.5.html) · [下一篇：apex 与 dlkm](10-apex与dlkm.md)
