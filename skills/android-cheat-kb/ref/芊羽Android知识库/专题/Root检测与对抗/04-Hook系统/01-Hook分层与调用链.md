# Hook 分层与调用链

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

## 四层

```text
┌─────────────────────────────────────────────┐
│ 应用 Java 代码                                │
│   ↓ 调用                                      │
│ framework.jar / services.jar                 │  ← Java 层 Hook 点
│   ↓ JNI                                       │
│ libandroid_runtime.so / 自定义 .so            │  ← Native 层 Hook 点
│   ↓ 系统调用                                  │
│ 内核（binder、vfs、net）                       │  ← 内核层 Hook 点
└─────────────────────────────────────────────┘
         ↑
    框架层（Xposed、Zygisk、Frida）在各层之间注入
```

| 层 | Hook 对象 | 典型手段 |
| --- | --- | --- |
| Java | `Method`、`Constructor`、字段 | 改 `ArtMethod` 入口、替换 `jmethodID` |
| Native | 函数地址、GOT 表项、指令字节 | inline patch、PLT／GOT 覆写 |
| 内核 | 系统调用、LSM 钩子、kprobe | 内核模块、eBPF |
| 框架 | 进程注入时机 | `app_process` 参数、Zygote 注入 |

## 调用链实例

以 `File.exists()` 为例，从 Java 到内核：

```text
File.exists()                       java.io.File
  → Libcore.os.access()             libcore.io.BlockGuardOs
    → Posix.access()                libcore.io.Posix（native 声明）
      → JNI: Posix_access           libjavacore.so
        → access(2)                 系统调用
          → 内核 vfs_access
```

四个可 Hook 的位置：

| 位置 | 改什么 | 效果 |
| --- | --- | --- |
| `File.exists` | Java 方法入口 | 所有调用者受影响 |
| `BlockGuardOs.access` | Java 方法入口 | 同上，但更底层 |
| `Posix_access` | JNI 符号或 native 实现 | 绕过 Java 层 Hook 的调用也受影响 |
| `access` 系统调用 | inline patch 或 seccomp | 最彻底 |

**越往下越难被上层绕过，也越难实现。** 检测方常用的策略正好相反：从下往上读，读到的值最可信。

## 框架的注入时机

| 框架 | 注入点 | 时机 |
| --- | --- | --- |
| Xposed（传统） | 替换 `app_process` | Zygote 启动时 |
| LSPosed | Zygisk 模块 + `app_process` | Zygote 启动 + 进程 fork 后 |
| Zygisk | Zygote 进程内 native 库 | Zygote 启动时 |
| Frida（server） | `ptrace` 附加 | 进程运行中 |
| Frida（gadget） | 随 APK 加载 | 应用启动时 |

时机决定了「能看到什么」：

```text
Zygote 启动 ──┬─ 注入（Xposed／Zygisk）──▶ 所有 fork 出的应用进程都带 Hook
              │
              └─ 不注入 ──▶ 干净进程

应用进程启动 ──┬─ gadget 加载 ──▶ 该进程被 Hook
               │
               └─ 运行中 ptrace ──▶ 该进程被 Hook（可被 TracerPid 发现）
```

## 代价对比

| 手段 | 实现难度 | 稳定性 | 可检测性 |
| --- | --- | --- | --- |
| Java 方法替换 | 低 | 高（API 稳定） | 中（栈帧、入口） |
| JNI 符号替换 | 中 | 中（依赖符号名） | 中 |
| inline patch | 高 | 低（指令长度、PC 相对） | 高（代码段哈希） |
| GOT 覆写 | 中 | 中（需 `mprotect`） | 中（GOT 表项异常） |
| 内核模块 | 很高 | 低（内核版本绑定） | 低（用户态看不到） |

## 写 Hook 前的检查单

| 项 | 为什么 |
| --- | --- |
| 目标方法是否被内联 | 内联后改入口无效 |
| 目标方法是否 `native` | native 方法走不同路径 |
| 是否在 `bootclasspath` | 影响注入时机 |
| 目标进程有几个 | 多进程需分别注入 |
| ART 编译模式 | AOT 编译的方法入口不同 |
| Android 版本 | `ArtMethod` 布局随版本变化 |

第二项与第五项最常被忽略。`native` 方法没有字节码，改 `ArtMethod` 入口等于改函数指针；AOT 编译的方法入口指向编译后的代码，而不是解释器。

## 验证方式

| 层 | 验证 |
| --- | --- |
| Java | 打日志、返回值、调用计数 |
| Native | `dlsym` 后打印地址、比对字节 |
| 内核 | `dmesg`、`/proc/kallsyms` |
| 框架 | 模块日志、作用域检查 |

## 一句话

Java 层改行为，Native 层改实现，内核层改规则，框架层改时机。先想清楚要改哪一层，再选工具。

[ART 运行时](https://source.android.com/docs/core/runtime) · [JNI 指南](https://developer.android.com/ndk/guides/jni-tips) · [下一篇：Java 层 ART 方法 Hook](02-Java层ART方法Hook.md)
