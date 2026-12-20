# ptrace 注入与反注入

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`ptrace` 附加受 SELinux 与 `hidepid` 限制，同 uid 或 root 才能附加。

## 作用

`ptrace` 是最「原始」的注入方式：附加、改寄存器、改内存、恢复。Frida 的 server 模式、gdb 都走这条路。

## 内容与格式

基本流程：

```text
1. ptrace(PTRACE_ATTACH, pid)     附加
2. waitpid(pid)                    等待停止
3. PTRACE_GETREGS / SETREGS        读写寄存器
4. PTRACE_PEEKTEXT / POKETEXT      读写内存
5. PTRACE_CONT                     继续
6. ptrace(PTRACE_DETACH, pid)      分离
```

注入库的常见做法：改 PC 指向 `dlopen`，在目标进程里加载 `.so`，再恢复现场。

## 在启动链中的位置

运行期，任意时刻。

## 在验证链中的位置

与 AVB 无关。

## 谁写入、谁更新

外部调试器／工具。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 场景 | 条件 |
| --- | --- |
| 附加同 uid 进程 | 需 `ptrace` 权限（SELinux 允许） |
| 附加其他应用 | 通常需 root |
| 附加系统进程 | 需 root + 策略允许 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/proc/self/status` 的 `TracerPid` 非 0 | 被附加 |
| `ptrace(PTRACE_TRACEME)` 失败 | 已有追踪者 |
| 时序异常 | 单步导致间隔变大 |

```sh
adb shell 'cat /proc/self/status | grep TracerPid'
```

## 查看与取证命令

```sh
adb shell 'pid=$(pidof com.example.target); cat /proc/$pid/status | grep -E "TracerPid|State"'
adb shell 'cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 附加失败 `EPERM` | SELinux 或 yama | 用 root 或改策略 |
| 附加后目标崩溃 | 寄存器恢复错误 | 检查保存/恢复 |
| 目标主动退出 | 反调试 | 见反调试篇 |

## 反注入

| 手段 | 原理 |
| --- | --- |
| `PTRACE_TRACEME` 自占 | 后来者无法附加 |
| 检测 `TracerPid` | 主动退出 |
| 多线程互检 | 一个线程被附加则退出 |
| 时序检测 | 单步导致异常 |

对抗见 [反调试与反分析对抗](../02-规避手法/09-反调试与反分析对抗.md)。

[返回注入卷](README.md) · [Hook 与注入痕迹](../01-检测面/08-Hook与注入痕迹.md) · [下一篇：进程名与命令行伪装](04-进程名与cmdline伪装.md)

[AOSP init 与 Zygote](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) · [Linux ptrace(2)](https://man7.org/linux/man-pages/man2/ptrace.2.html)
