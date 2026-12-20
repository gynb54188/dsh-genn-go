# SUSFS

<!-- freshness -->

> **适用版本**：SUSFS 1.5.1-gki-android14-5.15　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：需自编译内核或刷入带补丁内核；命令名随版本变化。

## 作用

内核补丁，提供路径、挂载、`stat`、`uname`、`cmdline` 五个维度的隐藏，是本地痕迹的最后一层。

## 能力

| 能力 | 覆盖 |
| --- | --- |
| `sus_path` | 文件存在性、`stat`、`readdir` |
| `sus_mount` | 挂载表 |
| `sus_kstat` | 文件元数据 |
| `hide_sus_mnts_for_non_su_procs` | 全部 sus 挂载 |
| `spoof_uname` | 内核版本 |
| `spoof_cmdline` | `/proc/cmdline` |
| `open_redirect` | 文件内容 |

## 配置

```sh
SUSFS=/data/adb/ksu/bin/ksu_susfs
$SUSFS show_version
$SUSFS add_sus_path /data/adb
$SUSFS add_sus_path /data/adb/modules
$SUSFS hide_sus_mnts_for_non_su_procs enable
$SUSFS spoof_uname "6.1.75-android14-11-g<hash>"
$SUSFS spoof_cmdline
```

`spoof_uname` 的字符串必须与官方格式一致，否则比不写更容易被识别。

## 前置条件

| 条件 | 说明 |
| --- | --- |
| 内核源码 | 需可编译 |
| KernelSU 集成 | 与 KSU 钩子配合 |
| KMI 匹配 | 与设备 GKI 一致 |
| 解锁 | 需刷入自定义 boot |

## 验证

```sh
adb shell 'ls /data/adb 2>&1'          # 普通进程：不存在
adb shell 'su -c "ls /data/adb"'       # Root：正常
adb shell 'uname -r'                    # 与基线一致
adb shell 'cat /proc/cmdline'           # 与基线一致
```

## 与其他模块的配合

| 组合 | 覆盖 |
| --- | --- |
| SUSFS + Zygisk Next | 本地全隐藏 |
| 上述 + TrickyStore | 加远程判据 |
| 上述 + HMA | 加包列表 |

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 卡 logo | 内核不匹配 | 刷回原 boot |
| 隐藏后功能异常 | 隐藏了依赖路径 | 缩小范围 |
| `ksu_susfs` 缺失 | 内核无补丁 | 换内核 |

## 边界

SUSFS 覆盖本地静态痕迹，不改变：包列表、远程证明、行为差异。

[返回模块库](../README.md) · [内核级隐藏与 SUSFS](../../Root检测与对抗/02-规避手法/07-内核级隐藏与SUSFS.md) · [隐藏内核模块](../../Root检测与对抗/11-隐藏Root/09-隐藏内核模块.md)
