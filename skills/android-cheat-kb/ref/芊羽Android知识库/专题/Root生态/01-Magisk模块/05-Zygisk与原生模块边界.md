# Magisk 原生组件的 Zygisk 边界

## 区分 APK、通用模块和 ABI 对应库

Zygisk 属于 Magisk 中的进程级原生扩展机制。它可以与普通 Shell 生命周期共存在同一个 ZIP。交付时记录是否依赖 Zygisk，以及目标进程属于哪个 ABI。模块的脚本成功与原生组件成功属于两项验收。运行只观察自有测试应用进程的初始化信息，日志里写入进程名、ABI 和模块版本便于归因。

| 要检查的东西 | 如何核对 |
| --- | --- |
| ZIP 中的本地库 | 核对每个 `zygisk/<ABI>.so` 的 ELF `Class`、机器类型、依赖和文件名。 |
| 运行时是否满足 | Manager 启用状态、当前 ROM ABI、对应进程的位宽。 |
| 初始化结果 | 找到对应测试进程的独立日志，确认它只初始化一次。 |
| 版本差异 | 查构建使用的 NDK、API 头文件和目标 Magisk 版本。 |

原生崩溃定位必须保留未剥离的发布符号和构建标识。先从同一 ABI 测试应用取得精确异常栈，然后再判断加载器、符号或业务代码。当系统出现启动问题，先记录由启用变化带来的可观测结果，再恢复到测试基线。

[Magisk Zygisk 开发指南](../../../vendor/topjohnwu/Magisk/docs/guides.md#zygisk) · [Android NDK ABI](https://developer.android.com/ndk/guides/abis) · [LSPosed 概念](../03-LSPosed/01-框架-模块与作用域.md)
