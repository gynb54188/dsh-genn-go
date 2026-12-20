# Hook 与注入痕迹

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`ArtMethod` 布局随大版本变化，偏移需按目标版本核对

## 映射表

`/proc/self/maps` 是进程地址空间的权威视图。注入的库必然出现在这里。

```sh
adb shell 'cat /proc/<pid>/maps | grep -Ei "frida|xposed|riru|zygisk|substrate|magisk|libhook"'
```

可疑特征：

| 特征 | 含义 |
| --- | --- |
| 路径含 `frida-agent`、`frida-gadget` | Frida 注入 |
| 路径含 `libxposed`、`XposedBridge` | Xposed 系框架 |
| 路径含 `libriru`、`zygisk` | Riru／Zygisk 注入 |
| `r-xp` 段但路径为匿名（无文件名、`[anon:...]`） | 手动 `mmap` 的可执行代码 |
| 路径在 `/data/local/tmp/`、`/dev/` 下 | 非常规加载位置 |
| 同一 `inode` 出现两次且权限不同 | 二次映射改写代码段 |

解析代码：

```c
#include <stdio.h>
#include <string.h>

static const char *NEEDLES[] = {
    "frida", "xposed", "riru", "zygisk", "substrate", "magisk", "libhook",
};

JNIEXPORT jint JNICALL
Java_com_example_probe_NativeProbe_scanMaps(JNIEnv *env, jclass clazz) {
    FILE *fp = fopen("/proc/self/maps", "r");
    if (!fp) return -1;
    char line[512];
    int hits = 0;
    while (fgets(line, sizeof line, fp)) {
        for (size_t i = 0; i < sizeof(NEEDLES) / sizeof(NEEDLES[0]); ++i) {
            if (strcasestr(line, NEEDLES[i])) { ++hits; break; }
        }
    }
    fclose(fp);
    return hits;
}
```

这条判据在 native 侧执行，无法被 Java 层 Hook 绕过。但反过来，注入方也可以 Hook `fopen`／`fgets`，或直接改写 `/proc/self/maps` 的输出——后者需要内核支持，代价高。

## 匿名可执行段

比名字更稳的判据是「有没有不该存在的可执行段」。正常 App 的 `r-xp` 段几乎都来自已加载的 ELF 文件；出现无路径的可执行段说明运行时代码生成或手工注入。

```kotlin
fun anonExec(): Int = File("/proc/self/maps").readLines().count { line ->
    line.contains("r-xp") && !line.substringAfterLast(' ').startsWith("/")
}
```

ART 的 JIT 会生成可执行内存，正常设备上也有若干匿名可执行段。所以要看**数量与大小**，与同型号零售机的基线比较，而不是「存在即异常」。

## 调试器与 ptrace

```kotlin
val traced = File("/proc/self/status").readLines()
    .firstOrNull { it.startsWith("TracerPid:") }
    ?.substringAfter(':')?.trim()?.toIntOrNull() ?: 0
val attached = traced != 0
val debuggable = android.os.Debug.isDebuggerConnected()
```

`TracerPid` 非零说明有进程正在 `ptrace` 本进程。这是 Frida、gdb、以及任何基于 `ptrace` 的插桩工具的共同特征。

反向手段：应用自己调用 `ptrace(PTRACE_TRACEME)` 占住调试槽位，让后来者无法附加。

```c
#include <sys/ptrace.h>

JNIEXPORT jint JNICALL
Java_com_example_probe_NativeProbe_claimTrace(JNIEnv *env, jclass clazz) {
    return ptrace(PTRACE_TRACEME, 0, 0, 0) == 0 ? 0 : 1;
}
```

## ART 方法入口

Xposed 系框架的核心操作是改写 `ArtMethod` 的入口指针。可以反查：

| 检查项 | 方法 | 异常表现 |
| --- | --- | --- |
| 入口指针落点 | 读 `ArtMethod.entry_point_from_quick_compiled_code` | 指向 `libxposed` 或匿名段 |
| 访问标志 | 读 `ArtMethod.access_flags_` | `kAccNative` 被置位但原方法非 native |
| 声明方法数 | `Class.getDeclaredMethods().size` | 与同版本基线不同 |
| 栈帧 | `Thread.currentThread().stackTrace` | 出现 `de.robv.android.xposed`、`LSPosed` |
| 类加载器 | `Class.getClassLoader()` | 出现非预期的 `XposedBridge` 类加载器 |

读 `ArtMethod` 需要 native 侧偏移，且偏移随 Android 版本变化。生产代码里通常改为读栈帧与类加载器，成本更低。

```kotlin
fun hookFrames(): List<String> = Throwable().stackTrace
    .map { it.className }
    .filter { it.contains("xposed", true) || it.contains("lsposed", true) }
```

注意：栈帧只在被 Hook 的方法**处于调用栈上**时才可见。框架自身的调用通常已经返回，所以这条判据漏报率高，适合做辅助。

## JNI 注册表

动态注册的 native 方法会在 `JNIEnv->RegisterNatives` 中登记。注入方若替换 native 方法，注册表会变化。检查方式：

```kotlin
// 反射读 ArtMethod 的 native 入口，与 .so 的符号表比对
val m = Target::class.java.getDeclaredMethod("check")
val nativeEntry = NativeProbe.entryOf(m)
val symbolAddr = NativeProbe.symbolAddr("libtarget.so", "Java_..._check")
val mismatch = nativeEntry != symbolAddr
```

实现依赖 ART 内部结构，仅在同一 Android 大版本内可靠。

## 代码段完整性

对关键 `.so` 的代码段做哈希，与安装时记录的基线比对。任何 inline hook 都会改写代码段字节。

```kotlin
fun textHash(): String {
    val maps = File("/proc/self/maps").readLines()
        .first { it.contains("libtarget.so") && it.contains("r-xp") }
    // 解析起止地址，读取 /proc/self/mem 对应区间，计算 SHA-256
    return sha256(readMem(rangeOf(maps)))
}
```

读取 `/proc/self/mem` 需要 `ptrace` 权限或同进程访问。同进程读自己的 `mem` 通常可行，但部分 ROM 会拒绝。

这条判据的强度很高：绕不过去就只能把代码段改回去（等于卸载 Hook），或者 Hook 掉哈希计算本身（又留下新的 Hook 痕迹）。

## 判据矩阵

| 判据 | 漏报 | 误报 | 被绕过难度 |
| --- | --- | --- | --- |
| `maps` 关键字 | 中（可改名） | 低 | 中 |
| 匿名可执行段数量 | 低 | 中（JIT） | 高 |
| `TracerPid` | 低 | 低 | 中（可 Hook 读取） |
| 栈帧类名 | 高 | 低 | 低 |
| 代码段哈希 | 低 | 低 | 高 |
| JNI 注册表比对 | 中 | 低 | 高 |

组合使用时，`maps` + `TracerPid` + 代码段哈希三条覆盖了绝大多数注入方式，且都在 native 侧，不受 Java Hook 影响。

对抗手段见 [Hook 框架自身隐藏](../02-规避手法/08-Hook框架自身隐藏.md) 与 [Hook 检测与反制矩阵](../04-Hook系统/07-Hook检测与反制矩阵.md)。

[Linux proc 手册](https://man7.org/linux/man-pages/man5/proc.5.html) · [ART 运行时](https://source.android.com/docs/core/runtime) · [返回检测面](README.md)
