# 进程名与 cmdline 伪装

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`comm` 可由 `prctl` 改，`cmdline` 需内核支持。

## 作用

框架进程名（`magiskd`、`ksud`）是最直白的证据。伪装分两级：改进程名（易）、改命令行（难）。

## 内容与格式

| 字段 | 长度 | 可改性 |
| --- | --- | --- |
| `/proc/<pid>/comm` | 15 字节 | `prctl(PR_SET_NAME)` 可改 |
| `/proc/<pid>/cmdline` | 完整 | 需内核支持 |
| `/proc/<pid>/exe` | 符号链接 | 指向实际二进制 |

```c
#include <sys/prctl.h>
prctl(PR_SET_NAME, "kworker/u8:2", 0, 0, 0);
```

## 在启动链中的位置

进程启动时设置，运行期可改。

## 在验证链中的位置

无关。

## 谁写入、谁更新

框架自身或注入的模块。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 目标 | 手段 | 残留 |
| --- | --- | --- |
| `comm` 正常 | `prctl` | `cmdline` 仍是原名 |
| `cmdline` 正常 | 内核 `spoof_cmdline` | 需自编译内核 |
| 两者都正常 | 内核方案 | 无（本地） |

### 一致性检查

```sh
adb shell 'for p in $(ls /proc | grep "^[0-9]"); do
  c=$(cat /proc/$p/comm 2>/dev/null); m=$(tr "\0" " " < /proc/$p/cmdline 2>/dev/null)
  [ "$c" != "${m%% *}" ] && echo "$p comm=$c cmdline=$m"; done' | head
```

`comm` 与 `cmdline` 首段不一致，说明被改过名。

## 检测信号

| 判据 | 强度 |
| --- | --- |
| `comm` 与 `cmdline` 不一致 | 高 |
| `exe` 指向 `/data/adb` 下 | 高 |
| 进程名像内核线程但 uid 非 0 | 高 |

第三条很实用：伪装成 `kworker` 的进程若 uid 是 root 或 shell，一眼可疑。

## 查看与取证命令

```sh
adb shell 'ps -A -o PID,USER,NAME,ARGS | head -30'
adb shell 'ls -l /proc/<pid>/exe'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 改名后功能异常 | 依赖自身名 | 恢复 |
| `cmdline` 改不了 | 无内核支持 | 用内核方案 |

[返回注入卷](README.md) · [隐藏进程与 proc](../11-隐藏Root/05-隐藏进程与proc.md) · [下一篇：多进程与子进程覆盖](05-多进程与子进程覆盖.md)

[AOSP init 与 Zygote](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) · [Linux ptrace(2)](https://man7.org/linux/man-pages/man2/ptrace.2.html)
