# Zygisk 与注入时序

<!-- freshness -->

> **适用版本**：Magisk v31.1 内置 Zygisk / Zygisk Next v1.5.3 / ReZygisk v1.0.0　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：Riru 注入方式已停更

## Zygisk 解决什么问题

传统 Xposed 替换 `app_process`，缺点是：与系统版本强绑定、修改可见、每次 Android 升级都可能失效。Zygisk 换了个思路：**在 Zygote 进程内加载 native 库**，不改可执行文件。

```text
init 启动 zygote（原始 app_process）
    │
    ▼
Zygisk 通过注入让 zygote 加载 libzygisk.so
    │
    ▼
zygote fork 出应用进程
    │
    ▼
每个进程在特定时机执行模块注册的回调
```

优势：

| 项 | 说明 |
| --- | --- |
| 不改 `app_process` | 系统文件字节不变 |
| native 实现 | 可 Hook native 与 Java 两侧 |
| 有明确的进程生命周期回调 | 便于精确控制注入时机 |
| 模块隔离 | 模块在独立进程处理配置 |

## 模块结构

一个 Zygisk 模块是 Magisk 模块，额外包含 native 库：

```text
module/
├── module.prop
├── zygisk/
│   └── arm64-v8a.so        ← 模块的 native 实现
└── (可选) webroot/          ← WebUI
```

`module.prop` 中声明：

```properties
id=my_zygisk_module
name=My Zygisk Module
version=1.0
versionCode=1
author=example
description=Example zygisk module
```

## 生命周期回调

Zygisk 的 API 以一组导出函数体现：

```cpp
#include <jni.h>
#include <sys/types.h>

// 模块加载时调用，返回模块选项
extern "C" void zygisk_module_entry(void *api, JNIEnv *env) {
    // 注册回调
}

// 进程 fork 后、应用代码执行前
void preAppSpecialize(AppSpecializeArgs *args) {
    // 此时可读进程名、UID，决定是否注入
}

// 应用代码初始化后
void postAppSpecialize(const AppSpecializeArgs *args) {
    // 可安全使用 JNI、加载 dex、安装 Hook
}
```

| 回调 | 时机 | 能做什么 |
| --- | --- | --- |
| `preAppSpecialize` | fork 后、`Runtime` 初始化前 | 读 UID／进程名、决定是否继续 |
| `postAppSpecialize` | 应用初始化后 | 用 JNI、加载模块 dex、Hook |
| `preServerSpecialize` | `system_server` 专用 | 系统服务注入 |
| `postServerSpecialize` | 同上 | 同上 |

**在 `preAppSpecialize` 里用 JNI 是危险的**：此时 ART 尚未完全初始化，调用 Java 方法可能崩溃。需要读进程名就用 `args->nice_name`。

## 时序

```text
zygote fork
    │
    ├─ preAppSpecialize(nice_name, uid, gids)
    │      │
    │      └─ 决定：跳过 / 继续
    │
    ├─ ART 初始化，加载应用类
    │
    ├─ postAppSpecialize()
    │      │
    │      └─ 加载模块 dex → 调用模块入口 → 安装 Hook
    │
    └─ Application.onCreate()
```

关键：`postAppSpecialize` 在 `Application.onCreate` 之前。因此模块可以在应用初始化前完成 Hook，这是相对 Frida 的核心优势。

## 与 Riru 的区别

| 项 | Riru | Zygisk |
| --- | --- | --- |
| 注入方式 | 替换 `libmemtrack` 等系统库 | Zygote 内 native 注入 |
| 模块 API | `riru_module` | `zygisk_module` |
| 状态 | 已停止维护 | Magisk 内置 |
| 兼容性 | 依赖具体系统库 | 更稳定 |

Riru 已基本被 Zygisk 取代。见到 `/data/adb/modules/riru_*` 说明是旧配置。

## 独立实现

Magisk 内置 Zygisk 之外，还有独立实现：

| 实现 | 模块目录 | 说明 |
| --- | --- | --- |
| 内置 Zygisk | — | Magisk 设置里开关 |
| Zygisk Next | `zygisksu` | 独立模块，自带 DenyList 集成 |
| ReZygisk | `rezygisk` | 开源实现 |

三者互斥。同时启用会导致 Zygote 崩溃或注入失败。

```sh
adb shell 'su -c "ls /data/adb/modules | grep -Ei \"zygisk|riru\""'
```

出现多个应只保留一个。

## 检测点

| 痕迹 | 位置 |
| --- | --- |
| `libzygisk.so` 映射 | `/proc/<pid>/maps` |
| 模块的 native 库 | 同上 |
| `/data/adb/modules/<id>/zygisk/` | 文件系统 |
| 注入后的内存布局异常 | 匿名可执行段 |

第一条是主要判据。Zygisk Next 提供隐藏项可消除它，见 [Hook 框架自身隐藏](../02-规避手法/08-Hook框架自身隐藏.md)。

## 开发建议

| 建议 | 原因 |
| --- | --- |
| 只在目标进程注入 | 减少崩溃面 |
| `preAppSpecialize` 里不做重活 | ART 未就绪 |
| 记录进程名与 UID | 排查注入失败 |
| 处理多架构 | arm64-v8a 与 armeabi-v7a |
| 出错时静默退出 | 避免拖垮目标应用 |

第五条尤其重要：Zygisk 模块抛异常可能导致目标应用启动失败，表现为「装了模块后某应用打不开」。

## 调试

```sh
# 模块日志
adb shell 'su -c "cat /data/adb/modules/<id>/zygisk.log" 2>/dev/null'

# Magisk 日志
adb shell 'su -c "cat /cache/magisk.log" | tail -50'

# 确认注入
adb shell 'pid=$(pidof com.example.target); cat /proc/$pid/maps | grep -i zygisk'
```

第三条有输出说明注入成功。

[Magisk Zygisk 说明](https://topjohnwu.github.io/Magisk/details.html) · [Zygisk Next](https://github.com/Dr-TSNG/ZygiskNext) · [下一篇：Frida 动态插桩](06-Frida动态插桩.md)
