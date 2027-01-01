# 04 · 动态调试（x64dbg / WinDbg / gdb / Frida / lldb）

## 一、断点怎么选（选错就白等）

| 类型 | 原理 | 适用 |
|---|---|---|
| INT3 软件断点 | 改 1 字节为 0xCC | 代码段、最常用 |
| 硬件断点 | 调试寄存器 DR0-3 | 只能 4 个，**对付自校验代码（不修改字节）** |
| 内存断点 | 改页保护属性 | 数据被读/写时触发，找"谁改了它" |
| 条件断点 | 命中后判断表达式 | 循环里只停关键那次 |
| 消息断点 | 钩窗口过程 | 点按钮触发逻辑时 |

**规律**：找"什么条件"用 INT3；找"谁写了这个值"用内存断点；找"哪次循环出的问题"用条件断点。

## 二、x64dbg

### 2.1 条件断点语法（类 C）

```
; 只当 eax == 0 时停
bp 0x401000, eax==0
; 只当字符串参数是 "abc" 时停
bp 0x401000, strcmp(utf8(rcx), "abc")==0
; 计数停第 100 次
bp 0x401000, $count==100
```

常用命令：`bp`/`bc`/`bd`/`be`、`r`（寄存器）、`d`（dump）、`stack`、`memmap`、`run`、`sti`（单步进入）、`sto`（单步跳过）。

### 2.2 定位校验点的 4 步

1. `Ctrl+G` 跳到目标 API（如 `MessageBoxA`），`F2` 下断。
2. 触发错误提示 → 断下 → `K`（调用栈）→ 找**本模块**里的返回地址。
3. 往上翻一个函数，找 `test eax,eax` / `cmp` + `jz/jnz` → 这是判断点。
4. `F8` 走到跳转处，`Space` 改 ZF 或直接把 `jz` 改 `jmp`，验证行为。

### 2.3 反调试对抗三板斧

- **PEB 反调试**：`ProcessBeingDebugged` 在 `fs:[0x30]+0x2`。在数据窗口盯这块，写入 0。
- **`NtQueryInformationProcess`**（`ProcessDebugPort`/`ProcessDebugObjectHandle`）：在 API 下断，返回处把 eax 置 0 / 把 `[rsp+0x28]` 输出值清零。
- **`ptrace(PTRACE_TRACEME)`**（Android）：hook `ptrace` 返回 0。
- **`OutputDebugString` 检测**：改返回值或直接跳过整个函数。

## 三、WinDbg（内核/崩溃/无 x64dbg 时）

```
sxe ld:target.exe          ; 加载时断
ba r1 0x401000             ; 读硬断
bp kernel32!CreateFileW "kb; gc"
!analyze -v
.ecxr                      ; 异常上下文
dt _PEB @$peb
!address eax
u poi(@rsp)                ; 反汇编返回地址
```

内核调试才用 `kd`，用户态用 x64dbg 更快。

## 四、gdb / pwndbg / gef

```bash
apt install -y gdb
pip install pwndbg    # 或 gef，别混装
```

常用：

```
b *0x4005a0
b *0x4005a0 if $rdi==0
r < input.txt
ni / si / c
x/16gx $rsp
vmmap
search -t string "flag"
set $eflags |= 0x40        ; 置 ZF
```

Android 上 gdb 附加需要 root + `ptrace` 允许：

```bash
gdbserver :1234 --attach $(pidof com.target)
# 本机
adb forward tcp:1234 tcp:1234
gdb-multiarch -ex "target remote :1234"
```

## 五、Frida（Android 首选）

### 5.1 连接

```bash
frida-ps -U                        # 列进程
frida -U -f com.target -l hook.js --no-pause
frida -U com.target -l hook.js     # 附加
```

### 5.2 三类 hook 骨架

```javascript
// ① native 函数
const base = Module.findBaseAddress("libtarget.so");
const f = base.add(0x3A21C);
Interceptor.attach(f, {
  onEnter(args) { console.log("[enter]", args[0].toInt32(), args[1].readUtf8String()); },
  onLeave(ret)  { console.log("[leave]", ret.toInt32()); ret.replace(ptr(1)); }
});

// ② Java 方法
Java.perform(() => {
  const C = Java.use("com.x.License");
  C.check.implementation = function (a, b) {
    console.log("check(", a, b, ")");
    return true;               // 直接放行
  };
});

// ③ 扫描内存
Process.enumerateRanges("rw-").forEach(r => {
  Memory.scan(r.base, r.size, "41 42 43 44", {
    onMatch(addr, size) { console.log("hit", addr, hexdump(addr, {length: 32})); }
  });
});
```

### 5.3 spawn vs attach

- `-f`（spawn）：**早于任何代码执行**注入，能过启动期反调试、能看到解密初期的内存。
- `-n`（attach）：进程已跑起来，适合"只关心某个操作"。
- 加固 App 常在 `attachBaseContext` 前做检测 → 用 spawn。

### 5.4 常用 frida 一行工具

```bash
frida-trace -U -f com.target -i "open*" -i "recv*" -i "strcmp"
frida-trace -U com.target -j '*!*license*'
objection -g com.target explore      # 图形化入口
```

## 六、Trace 与记录

```
[时间] 地址 模块+偏移 事件 参数
```

复现时只给"地址 + 偏移 + 参数"，不给绝对地址（ASLR）。

## 七、"我到底断对没有"三条判据

1. 断点命中次数符合预期（不是一次都没中，也不是刷屏）。
2. 命中后调用栈里能看到你预期的上层函数。
3. 手动改返回值/标志位，程序行为**立刻**变化。

三条里缺一条，就说明断在了错的地方（多半是断在了同名 API 的另一处）。

## 八、常见坑

| 现象 | 原因 | 解法 |
|---|---|---|
| INT3 被擦掉 | 程序自校验代码段 | 用硬件断点 |
| 断点不命中 | 走的是另一个模块的同名函数 | `bp module!func` 指定模块 |
| 附加即退出 | 反调试检测到调试器 | 先过 06，或用 Frida gadget |
| Frida 连不上 | 版本不一致 / server 没起 / 端口被占 | 对齐版本，改端口 27043 |
| 改完崩溃 | 改的是共享指令（同一段代码多路径复用） | 在跳转处改而不是在判断处改 |
---

> 作者：@assbl777　|　频道：@aits666
