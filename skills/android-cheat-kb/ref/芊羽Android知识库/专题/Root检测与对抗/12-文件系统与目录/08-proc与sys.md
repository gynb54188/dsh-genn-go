# /proc 与 /sys

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`/proc` 与 `/sys` 由内核提供，内容随内核版本变化。

## 作用

两个内核虚拟文件系统，不占磁盘。检测与取证的绝大多数信号来自这里。

## 内容与格式

`/proc` 关键条目：

| 路径 | 内容 |
| --- | --- |
| `/proc/<pid>/cmdline` | 进程命令行 |
| `/proc/<pid>/comm` | 进程短名（15 字节） |
| `/proc/<pid>/status` | 状态、`TracerPid`、`Uid`、`Seccomp` |
| `/proc/<pid>/maps` | 内存映射 |
| `/proc/<pid>/attr/current` | SELinux 上下文 |
| `/proc/<pid>/exe` | 可执行文件链接 |
| `/proc/self/mountinfo` | 本进程挂载视图 |
| `/proc/mounts` | 挂载表（简化） |
| `/proc/cmdline` | 内核命令行 |
| `/proc/version` | 内核版本 |
| `/proc/modules` | 已加载模块 |
| `/proc/net/tcp`、`tcp6` | 网络连接 |
| `/proc/partitions` | 分区表 |
| `/proc/config.gz` | 内核配置（若开启） |

`/sys` 关键条目：

| 路径 | 内容 |
| --- | --- |
| `/sys/fs/selinux/` | SELinux 策略与 `enforce` |
| `/sys/devices/soc0/` | SoC 标识 |
| `/sys/class/graphics/` | 显示参数 |
| `/sys/class/power_supply/` | 电池 |
| `/sys/block/` | 块设备 |
| `/sys/module/` | 模块参数 |
| `/sys/kernel/` | 内核状态 |

## 在启动链中的位置

内核启动时挂载，早于 `init`。

## 在验证链中的位置

`/proc/cmdline` 是 AVB 结论的源头，`/sys/fs/selinux/enforce` 反映策略状态。

## 谁写入、谁更新

内核。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 判据 | 来源 |
| --- | --- |
| `TracerPid` | `/proc/self/status` |
| 框架进程 | `/proc/*/cmdline` |
| 挂载异常 | `/proc/self/mountinfo` |
| 模块列表 | `/proc/modules` |
| SELinux 域 | `/proc/*/attr/current` |

## 检测信号

| 判据 | 强度 |
| --- | --- |
| `/proc/self/status` 的 `TracerPid` 非 0 | 高 |
| `/proc/self/maps` 含框架库 | 中 |
| `/proc/modules` 有异常模块 | 高 |
| `/sys/fs/selinux/enforce` 为 0 | 高 |

## 查看与取证命令

```sh
adb shell 'cat /proc/self/status | grep -E "TracerPid|Uid|Seccomp"'
adb shell 'cat /proc/self/mountinfo | wc -l'
adb shell 'cat /proc/modules | head'
adb shell 'cat /sys/fs/selinux/enforce'
adb shell 'getenforce'
```

## 故障表现与恢复

| 现象 | 原因 |
| --- | --- |
| `/proc/<pid>` 读不到 | SELinux 或 `hidepid` |
| `/proc/config.gz` 不存在 | 内核未开启 `IKCONFIG` |
| `/sys` 条目缺失 | 驱动未加载 |

## 权限限制

普通应用读其他进程的 `cmdline`、`maps` 会被 SELinux 拒绝。可用范围：

| 角色 | 可读范围 |
| --- | --- |
| 普通应用 | 自身 |
| `shell` | 多数进程 |
| root | 全部 |

这解释了为什么「应用级检测」在进程面很弱，而 `shell` 侧扫描很强。

[Linux proc(5)](https://man7.org/linux/man-pages/man5/proc.5.html) · [Linux sysfs](https://man7.org/linux/man-pages/man5/sysfs.5.html) · [下一篇：dev 与 dev/block](09-dev与dev-block.md)
