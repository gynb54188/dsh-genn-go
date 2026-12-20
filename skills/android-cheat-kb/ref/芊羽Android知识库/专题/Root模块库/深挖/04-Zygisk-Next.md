# Zygisk Next

<!-- freshness -->

> **适用版本**：Zygisk Next v1.5.3　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：配置项位置随版本变化，以模块 WebUI 为准。

## 作用

Zygisk Next 是 Magisk 内置 Zygisk 的独立替代实现：在 Zygote 内注入 native 代码，同时提供更完整的隐藏与 DenyList 集成。

## 与内置 Zygisk 的差异

| 项 | 内置 | Zygisk Next |
| --- | --- | --- |
| 版本 | 随 Magisk v31.1 | v1.5.3 |
| 模块目录 | — | `/data/adb/modules/zygisksu` |
| 自身隐藏 | 无 | 有（需开启） |
| DenyList 集成 | 有 | 有（独立配置） |
| 兼容性 | 通用 | 对新版应用更友好 |

## 安装与启用

```sh
adb shell 'su -c "ls -la /data/adb/modules/zygisksu"'
adb shell 'su -c "cat /data/adb/modules/zygisksu/module.prop"'
```

与内置 Zygisk 互斥：安装后需在 Magisk 设置里关闭内置 Zygisk，重启。

## 隐藏项

| 项 | 作用 |
| --- | --- |
| 隐藏自身映射 | 从目标进程 `maps` 移除 |
| 隐藏模块目录 | 配合 DenyList |
| 排除进程 | 与 DenyList 语义一致 |

开启后验证：

```sh
adb shell 'pid=$(pidof com.example.target)
cat /proc/$pid/maps | grep -ic zygisk'   # 期望 0
```

## 与 Shamiko 的关系

| 组合 | 效果 |
| --- | --- |
| Zygisk Next + DenyList（不强制） | 基础隐藏 |
| 上述 + Shamiko | 更完整的属性与 `/proc` 隐藏 |
| 上述 + SUSFS | 内核级兜底 |

三者叠加时注意：Shamiko 需要「Enforce DenyList」关闭。

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 开机卡住 | 与内置 Zygisk 共存 | 关闭其一 |
| 模块不加载 | ABI 不匹配 | 更新模块 |
| 应用崩溃 | 注入冲突 | 缩小作用域 |
| 隐藏无效 | 未开启隐藏项 | 在配置中开启 |

## 记录模板

| 项 | 值 |
| --- | --- |
| 版本 | v1.5.3 |
| 内置 Zygisk | 关闭 |
| DenyList 强制 | 关闭 |
| 隐藏项 | 已开启 |
| 复测 | `maps` 无命中 |

[返回模块库](../README.md) · [Zygisk 系注入实现对比](../../Root检测与对抗/05-注入与进程/02-Zygisk系注入实现对比.md) · [Hook 框架自身隐藏](../../Root检测与对抗/02-规避手法/08-Hook框架自身隐藏.md)
