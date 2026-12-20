# 进程、端口与 SELinux 域

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05

## 进程表

Root 框架都有常驻进程。读 `/proc` 比 `Runtime.exec("ps")` 可靠，后者在 Android 8 之后多数应用无权执行。

| 进程名 | 归属 | 说明 |
| --- | --- | --- |
| `magiskd` | Magisk | 守护进程，负责授权与模块 |
| `magiskd_logcat` | Magisk | 日志子进程 |
| `ksud` | KernelSU | 内核侧用户态助手 |
| `apd` | APatch | 用户态守护 |
| `lspd` | LSPosed | 框架服务 |
| `zygiskd` | Zygisk Next／ReZygisk | Zygisk 注入守护 |
| `frida-server` | Frida | 动态插桩服务端 |
| `shamiko` | Shamiko | 隐藏模块（部分版本无常驻进程） |

```kotlin
fun scanProcs(): List<String> = File("/proc").listFiles()
    ?.filter { it.name.all(Char::isDigit) }
    ?.mapNotNull { dir ->
        val cmdline = File(dir, "cmdline").let {
            runCatching { it.readText().trimEnd('\u0000') }.getOrNull()
        } ?: return@mapNotNull null
        val comm = runCatching { File(dir, "comm").readText().trim() }.getOrNull() ?: ""
        "$cmdline|$comm".takeIf { s ->
            listOf("magisk", "ksud", "apd", "lspd", "zygisk", "frida", "shamiko")
                .any { s.contains(it, ignoreCase = true) }
        }
    } ?: emptyList()
```

`cmdline` 是完整命令行，`comm` 是内核记录的 15 字节短名。两者可能不同：`comm` 可被 `prctl(PR_SET_NAME)` 改，`cmdline` 改起来更麻烦。对照两者能发现改名。

普通应用读 `/proc/<pid>/cmdline` 会因 SELinux 返回空。所以这条判据的实际可用范围是 `shell` 与系统域进程。App 内做检测时，用 `ActivityManager.getRunningAppProcesses()` 只能看到自己，价值有限——这也是为什么多数检测 App 选择 native 侧读 `/proc` 并依赖 `hidepid` 配置。

## 端口

Frida 默认监听 `27042`，`frida-server` 也常用 `27043`。

```sh
adb shell 'cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk "NR>1{print \$2}" | while read a; do
  port=$((16#${a#*:})); [ "$port" -gt 1024 ] && echo "$port"; done | sort -u'
```

`/proc/net/tcp` 的本地地址字段是十六进制，`0100007F:69A2` 表示 `127.0.0.1:27042`。

App 内检测用 `NetworkInterface` 或直接读 `/proc/net/tcp`（受 SELinux 限制）。更实用的是主动探测：尝试连接 `127.0.0.1:27042`，能连上说明有服务在监听。

```kotlin
fun fridaListening(): Boolean = runCatching {
    java.net.Socket().use { it.connect(java.net.InetSocketAddress("127.0.0.1", 27042), 200) }
    true
}.getOrDefault(false)
```

端口可改，`frida-server -l 0.0.0.0:12345` 或 `-l 127.0.0.1:0` 随机端口都能规避。因此端口扫描是低权重判据，主要用于发现「没做任何伪装」的现场。

## SELinux 域

`/proc/<pid>/attr/current` 给出进程的 SELinux 上下文。

| 上下文 | 含义 |
| --- | --- |
| `u:r:untrusted_app:s0:c…` | 普通第三方应用 |
| `u:r:platform_app:s0` | 平台签名应用 |
| `u:r:shell:s0` | adb shell |
| `u:r:su:s0` | 传统 su |
| `u:r:magisk:s0` | Magisk 进程 |

```sh
adb shell 'id; cat /proc/self/attr/current; getenforce'
adb shell 'ps -AZ | grep -E "magisk|ksud|apd|lspd"'
```

`ps -AZ` 输出安全上下文列，是排查框架进程最直接的方式。

## 强制模式

```sh
adb shell getenforce                 # Enforcing / Permissive
adb shell cat /sys/fs/selinux/enforce
adb shell 'dmesg | grep -i avc | tail -20'
```

`Permissive` 意味着策略未强制执行，是调试镜像或被人为关闭的特征。零售 `user` 版不应出现。

`avc: denied` 日志是排查权限问题的核心证据，格式包含源上下文、目标上下文、对象类别与操作：

```text
avc: denied { read } for pid=1234 comm="app" name="su" dev="dm-3" \
  ino=5678 scontext=u:r:untrusted_app:s0:c512,c768 \
  tcontext=u:object_r:magisk_file:s0 tclass=file permissive=0
```

这行同时说明：目标文件属于 `magisk_file` 类型。检测方即使读不到文件内容，只要能触发并读取审计日志，就能推断类型存在。

## 判据权重

| 判据 | 可用范围 | 权重 |
| --- | --- | --- |
| `ps -AZ` 命中框架进程 | shell／系统域 | 高 |
| `/proc/*/cmdline` 命中 | shell／系统域 | 高 |
| 端口 27042 可连 | 任意应用 | 中（易改） |
| `getenforce` 为 Permissive | 任意应用 | 中 |
| AVC 日志含框架类型 | 有日志读取权限者 | 高 |

对普通 App 而言，这一面的实用判据只有「端口可连」与「`getenforce` 为 Permissive」。其余需要更高权限，适合做自有设备上的取证，而不是上架应用的运行时检测。

## 取证脚本

```sh
adb shell 'echo "== id =="; id; echo "== enforce =="; getenforce; \
  echo "== procs =="; ps -AZ 2>/dev/null | grep -Ei "magisk|ksud|apd|lspd|zygisk|frida"; \
  echo "== ports =="; cat /proc/net/tcp 2>/dev/null | wc -l'
```

[Android SELinux](https://source.android.com/docs/security/features/selinux) · [Android 应用沙箱](https://source.android.com/docs/security/app-sandbox) · [下一篇：Play Integrity与证明链](07-Play-Integrity与证明链.md)
