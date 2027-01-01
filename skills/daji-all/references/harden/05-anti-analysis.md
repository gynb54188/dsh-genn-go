# 05 反调试 / 反注入 / 反 dump

## 1 反调试

### 1.1 检测手段与实现

| 手段 | 实现 | 强度 | 误报 |
|---|---|---|---|
| ptrace 自锁 | `ptrace(PTRACE_TRACEME)` 返回 -1 即有调试器 | 中 | 低 |
| TracerPid | 读 `/proc/self/status` 的 `TracerPid:` 字段 | 中 | 低 |
| 调试端口 | 检测 `adb` 端口 5555/5037 | 低 | 中 |
| 断点扫描 | 扫 `.text` 找 `0xCC`（x86）/ `BRK`（ARM） | 高 | 低 |
| 时间差 | 记录执行耗时，被单步则超长 | 中 | 高 |
| 硬件断点寄存器 | 读 `DR0-DR7`（x86） | 高 | 低 |

### 1.2 Java 层检测

```java
public static boolean isDebugged(Context ctx) {
    // 1 调试器附加
    if ((ctx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0)
        return true;

    // 2 调试已连接
    if (android.os.Debug.isDebuggerConnected()) return true;
    if (android.os.Debug.waitingForDebugger()) return true;

    // 3 TracerPid
    try {
        BufferedReader br = new BufferedReader(
            new FileReader("/proc/self/status"));
        String line;
        while ((line = br.readLine()) != null) {
            if (line.startsWith("TracerPid:")) {
                int pid = Integer.parseInt(line.substring(10).trim());
                br.close();
                if (pid != 0) return true;
            }
        }
        br.close();
    } catch (Exception ignored) {}

    return false;
}
```

判据：`frida -f pkg` 后该函数返回 true。

### 1.3 Native 层检测

```c
static int traced(void) {
    char buf[256];
    FILE *f = fopen("/proc/self/status", "r");
    if (!f) return 0;
    while (fgets(buf, sizeof(buf), f)) {
        if (!strncmp(buf, "TracerPid:", 10)) {
            int pid = atoi(buf + 10);
            fclose(f);
            return pid != 0;
        }
    }
    fclose(f);
    return 0;
}
```

---

## 2 反 frida

### 2.1 特征清单

| 特征 | 检测代码 |
|---|---|
| 端口 27042/27043 | `connect()` 到 127.0.0.1:27042 |
| maps 含 frida | 扫 `/proc/self/maps` 找 `frida`/`gum-js-loop`/`gadget` |
| 线程名 | 读 `/proc/self/task/*/comm` |
| 命名管道 | 找 `/data/local/tmp/re.frida.server` |
| 默认段 | 找 `frida_agent_main` 符号 |

### 2.2 实现

```java
public static boolean detectFrida() {
    // 1 maps 扫描
    try {
        BufferedReader br = new BufferedReader(
            new FileReader("/proc/self/maps"));
        String line;
        while ((line = br.readLine()) != null) {
            String l = line.toLowerCase();
            if (l.contains("frida") || l.contains("gum-js")
                || l.contains("gadget") || l.contains("xposed")) {
                br.close();
                return true;
            }
        }
        br.close();
    } catch (Exception ignored) {}

    // 2 端口探测
    try {
        java.net.Socket s = new java.net.Socket();
        s.connect(new java.net.InetSocketAddress("127.0.0.1", 27042), 200);
        s.close();
        return true;
    } catch (Exception ignored) {}

    // 3 线程名
    File taskDir = new File("/proc/self/task");
    File[] tasks = taskDir.listFiles();
    if (tasks != null) {
        for (File t : tasks) {
            try {
                BufferedReader br = new BufferedReader(
                    new FileReader(new File(t, "comm")));
                String name = br.readLine();
                br.close();
                if (name != null && (name.contains("gum-js")
                    || name.contains("gmain") || name.contains("gdbus")))
                    return true;
            } catch (Exception ignored) {}
        }
    }
    return false;
}
```

判据：`frida-server` 运行时返回 true；关掉后返回 false。

### 2.3 对抗升级

检测到之后做什么，三档：

| 档位 | 行为 | 代价 |
|---|---|---|
| 软拒绝 | 提示「环境异常」并退出 | 易被 patch |
| 静默降级 | 功能打折，不报错 | 难被发现 |
| 分散触发 | 多个检测点，命中任一走错误分支 | 难全部 patch |

推荐**分散触发**：把检测点散布在 5-10 个关键方法入口，任一命中走不同错误路径。

---

## 3 反 dump

### 3.1 反 dex dump

| 手段 | 实现 |
|---|---|
| 加载后清零 | `Arrays.fill(plain, (byte)0)` |
| 延迟解密 | 只在第一次调用时解密对应方法 |
| 分段解密 | 每 N 个方法一组，用完即清 |
| 反 maps 扫描 | 检测长时间打开 `/proc/self/maps` |

### 3.2 反 so dump

```c
// 段用完即恢复加密态
__attribute__((destructor))
static void reseal(void) {
    for (int i = 0; i < 2; i++) {
        uint8_t *p = (uint8_t*)(base + segs[i].addr);
        mprotect(p, segs[i].size, PROT_READ|PROT_WRITE);
        xchacha20(p, segs[i].size, segs[i].nonce);   // 再加密回去
        mprotect(p, segs[i].size, PROT_READ);
    }
}
```

反 dump 判据：`frida-dump` 拿到的 `.text` 是密文。

---

## 4 反 Xposed / 反 LSPosed

```java
public static boolean detectXposed() {
    // 1 类存在性
    try {
        Class.forName("de.robv.android.xposed.XposedBridge");
        return true;
    } catch (ClassNotFoundException ignored) {}

    // 2 堆栈特征
    for (StackTraceElement e : new Throwable().getStackTrace()) {
        if (e.getClassName().contains("xposed")
            || e.getMethodName().contains("handleHookedMethod"))
            return true;
    }

    // 3 方法被 hook（改过的 Method 对象反查）
    try {
        java.lang.reflect.Method m =
            Class.class.getDeclaredMethod("getDeclaredMethod",
                String.class, Class[].class);
        if (m.getDeclaringClass() != Class.class) return true;
    } catch (Exception ignored) {}

    return false;
}
```

判据：装 LSPosed 并激活后返回 true。

---

## 5 反模拟器

| 特征 | 检测 |
|---|---|
| CPU 型号 | `ro.kernel.qemu` = 1 |
| 硬件 | `ro.hardware` = goldfish/ranchu |
| 传感器 | 数量 < 5 或无加速度计 |
| 电话 | `getDeviceId()` 全 0 或无 |
| 文件 | 存在 `/dev/qemu_pipe` |
| 进程 | 有 `qemu-props` 进程 |

```java
public static boolean isEmulator() {
    return "1".equals(System.getProperty("ro.kernel.qemu"))
        || Build.FINGERPRINT.startsWith("generic")
        || Build.MODEL.contains("Emulator")
        || Build.HARDWARE.contains("goldfish")
        || Build.HARDWARE.contains("ranchu");
}
```

判据：模拟器上返回 true，真机返回 false。

---

## 6 开关设计（必须留）

反分析默认全开会导致自己也调不了。必须留关闭入口：

```java
private static final boolean ANTI_ON =
    !BuildConfig.DEBUG && !hasFlag("disabled_anti");

private static boolean hasFlag(String key) {
    // 从 assets 或私有目录读开关文件
    return new File(Environment.getDataDirectory(),
                    "local/tmp/" + key).exists();
}
```

判据：`touch /data/local/tmp/disabled_anti` 后所有检测失效。

---

## 7 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| 误判真机为模拟器 | 机型特征字符串巧合 | 用多特征投票，≥2 才判定 |
| 反调试导致自己崩 | ptrace 重复锁 | 只锁一次，用静态标志 |
| 反 frida 误报 | 其他应用也有 gum 线程 | 只扫自己的 `/proc/self/maps` |
| 检测被轻易 patch | 单个返回值 | 分散到多处，返回值用异或运算合成 |
| 关不掉 | 硬编码 true | 必须留开关（§6） |
| 性能下降 | 每帧都扫 maps | 降低频率，或只在冷启动扫一次 |
