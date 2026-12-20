# 隐藏进程与 proc

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`/proc` 由内核生成，用户态无法真正删除条目。

## 作用

框架都有常驻进程（`magiskd`、`ksud`、`apd`、`lspd`）。它们出现在 `/proc` 中，是可枚举的证据。

## 内容与格式

| 痕迹 | 位置 |
| --- | --- |
| 进程名 | `/proc/<pid>/comm`、`cmdline` |
| 可执行路径 | `readlink /proc/<pid>/exe` |
| 映射 | `/proc/<pid>/maps` |
| 端口 | `/proc/net/tcp` |

```sh
adb shell 'ps -AZ | grep -Ei "magisk|ksud|apd|lspd|zygisk"'
```

## 在启动链中的位置

守护进程在 `post-fs-data` 之后启动，随系统常驻。

## 在验证链中的位置

与 AVB 无关。

## 谁写入、谁更新

内核维护 `/proc`；框架只能改名，不能删除条目。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

### 用户态能做到的

| 手段 | 效果 | 代价 |
| --- | --- | --- |
| 改进程名（`prctl`） | `comm` 变化 | `cmdline` 仍是原值 |
| 改 `cmdline` | 需内核支持 | — |
| 端口改名 | 消除端口特征 | 功能可能失效 |

```sh
# 检查 comm 与 cmdline 是否一致（不一致说明改过名）
adb shell 'for p in $(ls /proc | grep -E "^[0-9]+$"); do
  c=$(cat /proc/$p/comm 2>/dev/null); m=$(tr "\0" " " < /proc/$p/cmdline 2>/dev/null)
  case "$c" in *magisk*|*ksu*|*apd*|*lspd*) echo "$p comm=$c cmdline=$m";; esac
done'
```

### 内核态才能做到的

| 手段 | 效果 |
| --- | --- |
| `hidepid` 挂载选项 | 非本用户进程不可见 |
| 内核钩子过滤 `readdir` | 条目消失 |
| SUSFS `sus_path` | 路径级隐藏 |

## 检测信号

| 判据 | 可用范围 | 强度 |
| --- | --- | --- |
| `ps -AZ` 命中 | shell／系统域 | 高 |
| `/proc/*/cmdline` 命中 | shell／系统域 | 高 |
| `comm` 与 `cmdline` 不一致 | 同上 | 中高（说明改过） |
| 端口 27042 可连 | 任意应用 | 中 |

## 查看与取证命令

```sh
adb shell 'ps -AZ | head -20'
adb shell 'ls /proc | grep -c "^[0-9]"'
adb shell 'cat /proc/net/tcp | wc -l'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 改名后功能异常 | 依赖自身进程名 | 恢复原名 |
| `hidepid` 导致读不到 | 挂载选项 | 调整或放弃该手段 |
| 内核钩子导致崩溃 | 过滤逻辑错误 | 回滚内核 |

## 边界

普通应用读不到其他进程的 `cmdline`（SELinux 限制），所以「进程面」对应用级检测的价值有限。它的真正威胁来自：

1. `shell` 权限的自动化扫描
2. 系统签名应用
3. 厂商风控组件（常持高权限）

对付这三类，只有内核级隐藏有效。

[返回隐藏 Root](README.md) · [进程端口与 SELinux](../01-检测面/06-进程端口与SELinux域.md) · [下一篇：隐藏属性与 cmdline](06-隐藏属性与cmdline.md)

[Magisk 技术细节](https://topjohnwu.github.io/Magisk/details.html) · [AOSP SELinux](https://source.android.com/docs/security/features/selinux)
