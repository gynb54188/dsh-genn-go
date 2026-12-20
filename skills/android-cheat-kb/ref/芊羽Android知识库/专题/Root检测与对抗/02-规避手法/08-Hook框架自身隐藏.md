# Hook 框架自身隐藏

<!-- freshness -->

> **适用版本**：Zygisk Next v1.5.3 / LSPosed v1.9.2　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：Riru 已停更（2022），不适用

## 三层痕迹

Hook 框架在目标进程里留下三类痕迹，对应三种消除手段：

| 层 | 痕迹 | 消除手段 |
| --- | --- | --- |
| 文件 | `/data/adb/lspd`、模块目录、`libxposed` | 挂载隔离或内核隐藏 |
| 内存 | `/proc/self/maps` 中的 `libxposed`、匿名可执行段 | 框架自身的隐藏项 |
| 行为 | 栈帧、方法入口被改写、类加载器异常 | 难以完全消除，只能降低可检测性 |

第三层是根本性的：只要方法被替换，行为就与原生不同。隐藏只能让「静态特征」消失，不能让「行为差异」消失。

## LSPosed 的隐藏

LSPosed 管理器有「隐藏」开关，作用是让管理器入口不可见。它**不隐藏** `/data/adb/lspd`，也不隐藏注入的库。

要隐藏这些，需要配合：

| 组合 | 效果 |
| --- | --- |
| LSPosed 隐藏 + DenyList | 目标进程看不到 `lspd` 目录与模块挂载 |
| LSPosed 隐藏 + Shamiko | 同上，且额外处理属性 |
| LSPosed 隐藏 + Zygisk Next 隐藏项 | 额外隐藏 `maps` 中的注入痕迹 |
| 上述 + SUSFS | 覆盖 `stat` 与 `readdir` |

## Zygisk Next 的隐藏项

Zygisk Next 提供独立于 Magisk DenyList 的隐藏配置，需要单独开启。开启后：

- 从目标进程的 `maps` 中移除自身映射
- 不向目标进程暴露 Zygisk 相关文件描述符
- 隐藏模块自身的挂载

```sh
# 检查模块目录与配置
adb shell 'su -c "ls -la /data/adb/modules/zygisksu"'
adb shell 'su -c "cat /data/adb/modules/zygisksu/module.prop"'
```

具体开关位置随版本变化，以模块自带的 WebUI 或 `module.prop` 说明为准。

## Shamiko 的作用面

Shamiko 读取 Magisk 的 DenyList，额外做：

| 项 | 说明 |
| --- | --- |
| 属性过滤 | 对目标进程隐藏部分 `ro.*` 异常值 |
| `/proc` 过滤 | 隐藏部分进程条目 |
| 挂载清理 | 补充 DenyList 未覆盖的挂载点 |
| Zygisk 痕迹 | 部分版本会清理自身映射 |

它需要「Enforce DenyList」处于关闭状态。开启后两套机制冲突，表现为隐藏失效。

## maps 清理的原理与限制

`/proc/self/maps` 由内核生成，用户态无法真正删除条目。所谓「清理」是两条路：

1. **在读取路径上过滤**：Hook `fopen`／`open`／`read`，对 `/proc/self/maps` 的读取结果做替换。
2. **避免被映射**：让注入的代码不以独立 ELF 形式出现在映射表里（例如直接写入已有可执行段）。

第一条留下新的 Hook 痕迹（`fopen` 被改），第二条实现难度高。实际框架多用第一条。

检测方可以反过来绕过：用 `syscall(SYS_openat, ...)` 直接调用，跳过被 Hook 的 libc 包装。

```c
int fd = syscall(SYS_openat, AT_FDCWD, "/proc/self/maps", O_RDONLY);
```

这条路径在多数框架的过滤范围之外，是当前较有效的检测手段。

## 匿名可执行段

即使映射表里没有 `libxposed` 字样，注入的代码仍需可执行内存。检查可执行段的来源：

```kotlin
fun execSegments(): List<String> = File("/proc/self/maps").readLines()
    .filter { it.contains("r-xp") || it.contains("rwxp") }
    .map { it.substringAfterLast(' ') }
```

正常应用的可执行段几乎都指向已加载的 `.so`。出现空来源或 `[anon:...]` 需与基线对比。ART 的 JIT 会产生匿名可执行段，所以判据是「数量与基线差异」，不是「存在」。

## 栈帧与方法入口

| 判据 | 可靠性 | 说明 |
| --- | --- | --- |
| 栈帧含 `de.robv.android.xposed` | 低 | 只在被 Hook 方法在栈上时可见 |
| `ArtMethod` 入口指向异常区域 | 高 | 需 native 侧读结构体 |
| 方法被标记 native 但原实现非 native | 高 | 同上 |
| `Class.getDeclaredMethods` 数量异常 | 中 | 需基线 |

第二条的实现依赖 ART 内部布局，随版本变化。跨版本方案通常改为「读 `/proc/self/mem` 校验代码段哈希」，见 [Hook 与注入痕迹](../01-检测面/08-Hook与注入痕迹.md)。

## 隐藏的极限

| 目标 | 可达性 |
| --- | --- |
| 消除文件与挂载痕迹 | 可达（命名空间 + 内核隐藏） |
| 消除 `maps` 字符串 | 可达（框架隐藏项） |
| 消除匿名可执行段 | 部分可达（取决于注入方式） |
| 消除方法入口差异 | 不可达（Hook 的本质） |
| 消除行为差异（时序、返回值） | 不可达 |

最后两行是硬边界。任何声称「完全隐形」的方案，实际做到的是「让常规检测手段失效」。

## 复测

```sh
adb shell 'pid=$(pidof com.example.target)
echo "== maps =="; nsenter -t $pid -m -- cat /proc/self/maps 2>/dev/null | grep -icE "xposed|zygisk|lspd|riru"
echo "== anon exec =="; nsenter -t $pid -m -- cat /proc/self/maps 2>/dev/null | grep -c "r-xp.*\\[anon"
echo "== lspd =="; nsenter -t $pid -m -- ls /data/adb/lspd 2>&1
'
```

三项都应为 0 或「不存在」。

## 组合建议

| 场景 | 组合 |
| --- | --- |
| 只用 Magisk + LSPosed | DenyList + Shamiko + LSPosed 隐藏 |
| 用 Zygisk Next | DenyList（不强制）+ Zygisk Next 隐藏 + HMA |
| 需过强检测 | 上述 + SUSFS + keybox |
| 自建模块开发 | 不必隐藏，保留完整日志 |

最后一行提示：开发阶段关闭所有隐藏，否则日志被过滤后无法定位问题。切换时记录当前配置，见 [跨框架故障与证据](../../Root生态/07-跨框架/03-故障与证据.md)。

[LSPosed](https://github.com/LSPosed/LSPosed) · [Zygisk Next](https://github.com/Dr-TSNG/ZygiskNext) · [下一篇：反调试与反分析对抗](09-反调试与反分析对抗.md)
