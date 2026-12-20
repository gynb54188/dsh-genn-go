# 属性与 Build 指纹

<!-- freshness -->

> **适用版本**：Android 8–17（API 26–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`ro.boot.*` 语义自 Android 10 起未变

## 关键属性

Android 的 `ro.*` 属性在 `init` 阶段从 `build.prop` 与内核 `cmdline` 导入，进程内只读。下表列出与 Root 状态直接相关的属性及其正常值。

| 属性 | 正常值（零售 `user` 版） | Root／工程机常见值 |
| --- | --- | --- |
| `ro.debuggable` | `0` | `1` |
| `ro.secure` | `1` | `0` |
| `ro.build.type` | `user` | `userdebug`、`eng` |
| `ro.build.tags` | `release-keys` | `test-keys`、`dev-keys` |
| `ro.build.selinux` | `1` | `0` |
| `ro.boot.verifiedbootstate` | `green` | `orange`、`yellow` |
| `ro.boot.flash.locked` | `1` | `0` |
| `ro.boot.veritymode` | `enforcing` | `disabled`、`logging` |
| `service.adb.root` | `0` | `1` |
| `ro.kernel.qemu` | 不存在或 `0` | `1`（模拟器） |
| `ro.crypto.state` | `encrypted` | `unencrypted` |

`ro.boot.*` 来自 bootloader 传给内核的 `cmdline`，普通进程无法修改，只能由 bootloader 或内核补丁改写。因此 `ro.boot.verifiedbootstate` 与 `ro.boot.flash.locked` 的可信度高于 `ro.build.*`。这也是为什么解锁 bootloader 的设备即使刷回官方镜像仍会被判定为不完整。

## 三路读取

同一个属性有三个读取入口，任一被 Hook 就会产生矛盾：

```kotlin
// 1. Java 层 Build 常量
val tagsJava = Build.TAGS

// 2. native __system_property_get
val tagsNative = SystemPropertiesBridge.get("ro.build.tags", "")

// 3. 命令行
val tagsShell = Shell.exec("getprop ro.build.tags").trim()
```

`Build.TAGS` 是类加载时从属性读取的静态字段，`__system_property_get` 每次实时读。两者在启动后修改属性时会不一致——这正是 `resetprop -n` 的痕迹。第三种走 `Runtime.exec`，在应用沙箱内可能因 `SELinux` 或 `seccomp` 被拒。

一致性检查：

```kotlin
fun inconsistent(): Boolean =
    Build.TAGS != SystemPropertiesBridge.get("ro.build.tags", Build.TAGS)
```

命中说明属性在进程启动后被改过，或 `Build` 类被替换。

## 属性区文件

属性最终存放在共享内存映射文件 `/dev/__properties__/`，按 SELinux 上下文分片。直接读取这些文件可以绕过属性 API：

```sh
adb shell 'ls -lZ /dev/__properties__/ | head -20'
adb shell 'strings /dev/__properties__/properties_android 2>/dev/null | grep -E "debuggable|build.tags"'
```

普通应用通常没有权限读该目录。能用这条判据的是 `shell` 与系统域进程。在自有检测端（系统签名或 `shell` 权限）上它很有价值，普通 App 不必依赖。

## 枚举属性

`__system_property_foreach` 可以遍历全部属性，用于发现「不该存在的属性」，例如某框架注册的自定义键：

```c
#include <sys/system_properties.h>

static void cb(const char *key, const char *value, void *cookie) {
    int *count = cookie;
    if (strstr(key, "magisk") || strstr(key, "ksu") || strstr(key, "apatch")) {
        __android_log_print(ANDROID_LOG_INFO, "probe", "%s=%s", key, value);
        ++*count;
    }
}

JNIEXPORT jint JNICALL
Java_com_example_probe_NativeProbe_scanProps(JNIEnv *env, jclass clazz) {
    int count = 0;
    __system_property_foreach(cb, &count);
    return count;
}
```

枚举本身在 Android 8 之后受 SELinux 限制，只能看到同上下文分片的属性。看不到不等于不存在，结论要写成「在可读分片内未发现」。

## `ro.*` 与 `persist.*` 的差别

| 类别 | 存储 | 重启后 | 可否运行时修改 |
| --- | --- | --- | --- |
| `ro.*` | `build.prop`／`cmdline` | 保留 | 需 `resetprop` 一类工具，且不落盘 |
| `persist.*` | `/data/property/` | 保留 | 可写，落盘 |
| 普通属性 | 内存 | 丢失 | 可写 |

`resetprop -n` 只改内存，重启失效；不带 `-n` 会尝试同时写 `/data/property`，对 `ro.*` 无效。因此属性伪装必须在每次启动后重新执行，通常放在模块的 `post-fs-data.sh` 或 `service.sh` 里，见 [属性与文件伪装](../02-规避手法/02-属性与文件伪装.md)。

## 一致性矩阵

| 交叉项 | 矛盾含义 |
| --- | --- |
| `Build.TAGS` ↔ `ro.build.tags` | 属性被运行时改写 |
| `ro.build.type=user` ↔ `ro.debuggable=1` | 属性被挑选性修改，遗漏了配套项 |
| `ro.boot.verifiedbootstate=green` ↔ `ro.boot.flash.locked=0` | 解锁状态与验证状态矛盾 |
| `ro.build.fingerprint` ↔ `ro.product.*` 组合 | 指纹拼接与实际产品名不符 |
| `ro.build.version.security_patch` ↔ 实际补丁级别 | 补丁日期被前移 |

最后一项需要平台侧配合：`MEETS_STRONG_INTEGRITY` 在 Android 13 及以上要求一年内的安全更新，服务端可交叉比对补丁日期与版本号。伪造补丁日期会让「设备声称很新」与「系统版本很旧」冲突。

## 取证命令

```sh
adb shell 'getprop | grep -E "ro\.(debuggable|secure|build\.(type|tags|selinux|fingerprint))|ro\.boot\.(verifiedbootstate|flash\.locked|veritymode)|service\.adb\.root"'
adb shell 'cat /proc/cmdline'
```

`/proc/cmdline` 里的 `androidboot.verifiedbootstate`、`androidboot.flash.locked`、`androidboot.veritymode` 是属性来源，两者对照可发现属性层篡改。

[AOSP 属性系统](https://source.android.com/docs/core/architecture/init/property-system) · [Android Build 类](https://developer.android.com/reference/android/os/Build) · [下一篇：挂载表与命名空间](04-挂载表与命名空间.md)
