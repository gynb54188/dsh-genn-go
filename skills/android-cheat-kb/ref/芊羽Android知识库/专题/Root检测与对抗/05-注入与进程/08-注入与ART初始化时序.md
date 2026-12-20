# 注入与 ART 初始化时序

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：回调名以 Zygisk API 为准，不同实现略有差异。

## 作用

在 `preAppSpecialize` 里调用 Java 方法会崩溃，因为 ART 还没就绪。理解时序能避免大量「莫名崩溃」。

## 内容与格式

```text
zygote fork
  ↓
preAppSpecialize(args)
  ├─ ART 未完全初始化
  ├─ 可读：args->nice_name、uid、gids
  └─ 不可做：JNI 调用、Java 反射、加载 dex
  ↓
ART 初始化、加载应用类
  ↓
postAppSpecialize(args)
  ├─ ART 就绪
  ├─ 可做：JNI、Java Hook、加载模块 dex
  └─ 时机：Application.onCreate 之前
  ↓
Application.onCreate
```

## 在启动链中的位置

Zygote fork 之后、应用初始化之前。

## 在验证链中的位置

无关。

## 谁写入、谁更新

框架回调实现。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 想在什么时候 Hook | 用哪个回调 |
| --- | --- |
| 应用代码执行前 | `postAppSpecialize` |
| 读进程名决定是否注入 | `preAppSpecialize` |
| `system_server` | `preServerSpecialize`／`postServerSpecialize` |

## 检测信号

| 现象 | 说明 |
| --- | --- |
| 崩溃栈含 `preAppSpecialize` | 在错误时机调用了 JNI |
| Hook 生效但太晚 | 用了运行期注入 |
| 部分类 Hook 不到 | 类尚未加载 |

## 查看与取证命令

```sh
adb shell 'su -c "cat /data/adb/modules/<id>/zygisk.log" | head -30'
adb logcat -d | grep -iE "zygisk|specialize" | head -20
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 应用启动即崩 | `preAppSpecialize` 里做重活 | 移到 `post` |
| Hook 不生效 | 类未加载 | 用类加载回调 |
| 只有部分进程生效 | 进程判断错误 | 检查 `nice_name` |

## 实践建议

1. `preAppSpecialize` 只做「判断是否继续」，不做业务。
2. 所有 JNI 与 Java 操作放 `postAppSpecialize`。
3. 需要 Hook 尚未加载的类时，用类加载器回调而非固定时机。
4. 出错时静默退出，避免拖垮目标应用。

[返回注入卷](README.md) · [Zygisk 与注入时序](../04-Hook系统/05-Zygisk与注入时序.md) · [返回专题](../README.md)

[AOSP init 与 Zygote](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) · [Linux ptrace(2)](https://man7.org/linux/man-pages/man2/ptrace.2.html)
