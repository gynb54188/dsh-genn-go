# Zygisk 系注入实现对比

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：三者互斥，同时启用会导致 Zygote 崩溃。

## 作用

三个实现做同一件事：在 Zygote 内加载 native 代码。差异在 ABI、隐藏能力与兼容性。

## 内容与格式

| 项 | 内置 Zygisk | Zygisk Next | ReZygisk |
| --- | --- | --- | --- |
| 版本 | 随 Magisk v31.1 | v1.5.3 | v1.0.0 |
| 模块目录 | — | `zygisksu` | `rezygisk` |
| 模块 ABI | Magisk 定义 | 兼容 + 扩展 | 兼容 |
| DenyList 集成 | 有 | 有（独立配置） | 部分 |
| 自身隐藏 | 无 | 有 | 部分 |
| 适用 | 通用 | 新版应用兼容 | 开源偏好 |

## 在启动链中的位置

都在 Zygote 启动时加载，fork 后按 `preAppSpecialize`／`postAppSpecialize` 回调。

## 在验证链中的位置

作为模块安装，不改分区；但模块文件在 `/data/adb`，属本地痕迹。

## 谁写入、谁更新

通过 Magisk 模块机制安装与更新。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 需求 | 选择 |
| --- | --- |
| 最省事 | 内置 Zygisk |
| 新版应用兼容 | Zygisk Next |
| 开源审计 | ReZygisk |
| 需要自身隐藏 | Zygisk Next |

## 检测信号

| 判据 | 内置 | Next | ReZygisk |
| --- | --- | --- | --- |
| `maps` 含 `zygisk` | 是 | 可隐藏 | 部分 |
| 模块目录 | — | `/data/adb/modules/zygisksu` | `.../rezygisk` |
| 线程名 | 有 | 可改 | 部分 |

## 查看与取证命令

```sh
adb shell 'ls /data/adb/modules | grep -Ei "zygisk|rezygisk"'
adb shell 'pid=$(pidof com.example.target); cat /proc/$pid/maps | grep -ic zygisk'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 开机卡住 | 两个实现共存 | 只留一个 |
| 模块不加载 | ABI 不匹配 | 换实现 |
| 应用崩溃 | 注入冲突 | 缩小作用域 |

[返回注入卷](README.md) · [Zygisk 与注入时序](../04-Hook系统/05-Zygisk与注入时序.md) · [下一篇：ptrace 注入与反注入](03-ptrace注入与反注入.md)

[AOSP init 与 Zygote](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) · [Linux ptrace(2)](https://man7.org/linux/man-pages/man2/ptrace.2.html)
