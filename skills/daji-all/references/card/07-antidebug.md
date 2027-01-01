# 07 反调试 / 反注入 / 完整性校验

先判断有没有，再决定要不要处理。**绝大多数卡密程序的反调试很弱**，别自己吓自己。

## 一、快速判断

```bash
strings -n 5 f.so | grep -aiE 'frida|xposed|magisk|substrate|TracerPid|ptrace|gum-js|27042|27043|/proc/self/maps|/proc/self/status|debug'
```

命中的每一条对应一种检测。全空 ⇒ 基本没做反调试，直接干活。

## 二、常见检测与处理

### 1. `ptrace(PTRACE_TRACEME, 0, 0, 0)`

**特征**：导入 `ptrace`，启动时调用一次，失败就退出。

```bash
# patch：让 ptrace 直接返回 0
# aarch64: mov w0,#0; ret  → 00 00 80 52 C0 03 5F D6
```

或 frida 直接拦：

```javascript
Interceptor.replace(Module.findExportByName(null, "ptrace"), new NativeCallback(
    (req, pid, addr, data) => 0, "long", ["int","int","pointer","pointer"]));
```

### 2. `/proc/self/status` 里的 `TracerPid`

**特征**：读文件，解析 `TracerPid:`，非 0 就退出。

处理：hook `fopen/fread` 或读到的 buffer，把 `TracerPid:\t1234` 改成 `TracerPid:\t0`；或者 patch 比较处。

### 3. 扫 `/proc/self/maps` 找 frida/xposed

**特征**：遍历 maps，搜 `frida`、`gum-js`、`xposed`、`substrate`。

处理（按省事程度）：

1. 用改名后的 frida-server（`frida-server` → `xxx`，重启）
2. 用 Magisk 的 Zygisk + Shamiko 隐藏
3. hook `strstr/strcmp`，遇到这些关键字返回 0
4. 直接 patch 掉扫描函数

```javascript
// 让它永远找不到
const s = Module.findExportByName(null, "strstr");
Interceptor.attach(s, {
    onEnter(a) { this.h = a[0]; this.n = a[1].readCString(); },
    onLeave(r) {
        if (/frida|gum|xposed|substrate/i.test(this.n||"")) this.retval = ptr(0);
    }
});
```

### 4. 端口探测（27042/27043）

**特征**：`connect` 到 127.0.0.1:27042。

处理：frida 换端口（`frida-server -l 0.0.0.0:12345`），或 hook `connect` 让这些端口返回失败。

### 5. 时间差反调试

**特征**：取两次 `clock_gettime`，差值过大就认为在单步。

处理：hook 时间函数返回恒定值（**注意：会连带影响 TLS、日志、心跳**，尽量只在 switch 里短暂生效）。

### 6. 完整性自校验（CRC / 签名）

**特征**：
- 启动时读自己的文件（`open("/proc/self/exe")` 或读 so 路径）
- 搜 `md5`、`crc32`、`sha256` 常量
- APK 里读 `PackageInfo.signatures`

**处理**：
1. 找校验函数 → patch 成 `return 1`
2. 或者改校验的期望值（难，因为值被编译进去了）
3. 或在文件被读取时 hook `read`，返回原始内容（针对"读自己比对"）

```bash
# 定位：搜它自己的路径字符串，再看谁 open 了它
python3 scripts/card/elf_hunt.py f.so --find "libsjz_payload"
```

### 7. 调试器名检测

`strings` 里出现 `gdb`、`lldb`、`ida`、`ida64`、`ghidra` ⇒ 扫进程名。处理同上：hook 读取或改名。

## 三、反注入（对 frida 的对抗）

| 手段 | 表现 | 处理 |
|---|---|---|
| 检测 `gum-js-loop` 线程名 | frida 一挂就退出 | `frida-server` 改名 + 编译时改线程名 |
| 检测 `frida-agent` 模块 | maps 里出现 | gadget 注入 + 改名 |
| inline hook 检测（比对函数前几字节） | 程序崩溃或退出 | 用 `Interceptor.replace` 改返回而非 inline，或直接静态 patch |
| 自校验内存段 | 改了代码就崩 | 关掉 `mprotect` 校验或用硬件断点 |

## 四、策略：能静态就不动态

顺序：

1. **字符串全空** ⇒ 无对抗，静态 patch 一把梭
2. **有检测但很弱** ⇒ 静态 patch 检测函数（最稳，不依赖 frida）
3. **有强对抗** ⇒ 静态 patch 优先，frida 只用于 dump 一次
4. **完全静态化**（改完文件不用任何注入）是终极目标

## 五、别踩的坑

1. 先 hook 再启动 vs 启动后 hook：反调试在 `init_array` 里，**必须 `-f` 启动时挂载**
2. `Interceptor.attach` 本身会被检测（inline hook 改字节）⇒ 改用 `replace` 或 `Stalker`
3. 反调试失败不一定是退出，也可能是**功能降级**（跑得起来但不好使）
4. 有些程序检测到调试器后**不退出，而是上报服务端**——这时候你会被封卡密，而不是崩
