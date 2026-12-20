# APatch 与 KernelPatch

<!-- freshness -->

> **适用版本**：APatch 11289 / KernelPatch 0.13.9　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：APM／KPM 为 APatch 的模块形态。

## 作用

APatch 基于内核补丁（KernelPatch）实现 Root，不修改内核源码，而是运行时打补丁。特点是兼容 GKI 内核且痕迹较少。

## 结构

| 组件 | 作用 |
| --- | --- |
| KernelPatch | 内核补丁层 |
| APatch Manager | 管理器 |
| APM | APatch 模块 |
| KPM | 内核模块（Kernel Patch Module） |
| `/data/adb/ap` | 工作目录 |

## 与 KernelSU 的差异

| 项 | KernelSU | APatch |
| --- | --- | --- |
| 内核修改 | 需集成或 LKM | 运行时补丁 |
| 模块形态 | Magisk 兼容 | APM／KPM |
| GKI 兼容 | 需匹配 KMI | 较宽松 |
| 痕迹 | `ksud` | `apd` |

## 配置

```sh
adb shell 'su -c "ls /data/adb/ap"'
adb shell 'su -c "cat /data/adb/ap/module.prop 2>/dev/null"'
```

## 检测面

| 痕迹 | 位置 |
| --- | --- |
| `/data/adb/ap` | 文件 |
| `apd` 进程 | `/proc` |
| 内核补丁特征 | `dmesg`／`uname` |
| 管理器包名 | 包列表 |

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 开机卡 logo | 补丁与内核不匹配 | 刷回 boot |
| 模块不生效 | APM 格式错误 | 检查 `module.prop` |
| KPM 加载失败 | 内核版本不符 | 换版本 |

[返回模块库](../README.md) · [APatch 文档](https://apatch.dev/zh_CN/) · [Root 生态 APatch](../../Root生态/05-APatch/README.md)
