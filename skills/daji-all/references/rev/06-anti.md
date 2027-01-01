# 06 · 反分析对抗（反调试 / 反虚拟机 / 反 Frida / 混淆）

## 一、先认清一件事

反分析不是"不可破"，它只是筛子。壳作者能做的只有：**提高你的时间成本**。
所以策略永远是：**找到它用哪几种检测 → 用最便宜的方式让它们全返回"正常"**，而不是逐个硬刚。

## 二、反调试检测清单与绕过

### 2.1 Windows 用户态

| 检测 | API / 位置 | 绕过 |
|---|---|---|
| `IsDebuggerPresent` | `kernel32!IsDebuggerPresent` | hook 返回 0 |
| `CheckRemoteDebuggerPresent` | 同上，输出参数 | hook，把输出写 0 |
| PEB.BeingDebugged | `fs:[0x30]+0x2` | 运行时写 0；或 hook `NtQueryInformationProcess` |
| `NtQueryInformationProcess` | `ProcessDebugPort(7)` / `ProcessDebugObjectHandle(0x1E)` / `ProcessDebugFlags(0x1F)` | 统一 hook：当 `InfoClass` 是这三个时返回 `STATUS_SUCCESS` 且输出 0/1 |
| `NtSetInformationThread` | `ThreadHideFromDebugger(0x11)` | hook 直接返回成功，不执行 |
| `NtClose` 无效句柄 | 关句柄抛异常 → SEH 判断 | 在 SEH 处理器里跳过，或 hook `NtClose` 对无效句柄返回 0 |
| 时间差检测 | `GetTickCount`、`rdtsc`、`QueryPerformanceCounter` | hook 时间函数做均值化；或 hook `rdtsc` 返回递增小值 |
| 硬件断点检测 | `GetThreadContext` 读 `Dr0-Dr3` | hook 返回全 0 |
| 断点扫描 | 扫 `0xCC` 字节 | 用硬件断点；或 hook 扫描函数 |
| 窗口枚举 | `EnumWindows` 找 `x64dbg`/`OllyDbg` 类名 | hook `EnumWindows` 过滤掉 |
| 进程枚举 | `CreateToolhelp32Snapshot` | hook 过滤调试器进程名 |
| 异常型（INT 3 / INT 2D） | 自己触发异常看是否被调试器吃掉 | 调试器设置里把异常交给程序；或 patch 掉 |

**一次搞定的写法（Frida，Windows）**：

```javascript
["IsDebuggerPresent","CheckRemoteDebuggerPresent"].forEach(n => {
  Interceptor.attach(Module.getExportByName("kernel32.dll", n), {
    onLeave(r) { r.replace(0); }
  });
});
Interceptor.attach(Module.getExportByName("ntdll.dll","NtQueryInformationProcess"), {
  onEnter(a) {
    this.cls = a[1].toInt32();
    this.out = a[2];
  },
  onLeave(r) {
    if ([7,0x1e,0x1f].includes(this.cls) && !this.out.isNull()) {
      this.out.writeU32(0);
      r.replace(0);
    }
  }
});
```

### 2.2 Linux / Android

| 检测 | 位置 | 绕过 |
|---|---|---|
| `ptrace(PTRACE_TRACEME)` 返回 -1 | 直接调 | hook `ptrace` 返回 0 |
| `/proc/self/status` 里 `TracerPid` | 读文件 | hook `open`/`fopen` + `read` 过滤，或 mount 覆盖 |
| `/proc/self/maps` 找 frida/xposed 段 | 读文件 | 同上，过滤 `frida`/`gum`/`xposed` 行 |
| `pthread_create` 检测 | 反调试线程 | hook 掉该线程创建 |
| `fork` + 父进程 ptrace 子进程 | 双进程保护 | 跟子进程，hook 两处 |
| `inotify` 监听自身内存改动 | 高级壳 | 少见，改用内存 hook 而非 patch |
| 端口扫描 27042 | Frida 默认端口 | frida-server 改 `-l 0.0.0.0:8899` |
| 线程名检测 `gum-js-loop` | 高级 | 用 gadget 而非 server，或改名 |

```javascript
// Android 通用反调试清道夫
const ptrace = Module.getExportByName(null, "ptrace");
Interceptor.replace(ptrace, new NativeCallback(function (req) {
  return 0;
}, "long", ["int","int","pointer","pointer"]));
```

## 三、反虚拟机 / 反沙箱

### 3.1 检测点

- **硬件指纹**：MAC 前缀（`00:0C:29` VMware、`08:00:27` VBox、`00:15:5D` Hyper-V）、CPU 型号含 "Virtual"、核心数 1-2、内存 <4G、硬盘 <80G。
- **注册表/文件**：`HKLM\SOFTWARE\VMware, Inc.`、`C:\Windows\System32\drivers\vmmouse.sys`、`SbieDll.dll`。
- **进程/服务**：`vmtoolsd.exe`、`VBoxService.exe`、`prl_tools.exe`。
- **固件**：`Win32_BIOS` 里 "VMware"/"VirtualBox"/"QEMU"。
- **行为**：鼠标不动、无用户交互、开机时间极短、屏幕分辨率小、无最近文档。
- **网络**：`inetsim` 特征、DNS 返回 127.0.0.1、网关 MAC 固定。

### 3.2 绕过

| 手段 | 做法 |
|---|---|
| 改指纹 | `hardwareid` 改注册表；VMware 用 `SMBIOS.reflectHost = "TRUE"` |
| 加交互 | 分析前跑一段鼠标移动脚本；`pyautogui` 定时抖一下 |
| 延长运行 | 把睡眠检测 API 的等待时间缩短（hook `Sleep`） |
| 改文件/注册表 | 补齐 `vmmouse.sys` 等占位文件，注册表值删掉 |
| 换真机 | 原生 Android 真机 / 二手笔记本，成本最低效果最好 |
| 网络仿真 | `inetsim` + 自定义 DNS，把可疑域名都指到本地服务 |

### 3.3 反沙箱的"人性检测"

程序会检测：桌面宽度/高度、鼠标轨迹（是否直线移动）、点击间隔（是否恒定）、是否有输入法、是否有浏览器历史。
绕过：**手工操作 + 随机延时**，比任何 hook 都省事。

## 四、反 Frida / 反 Xposed

| 检测 | 绕过 |
|---|---|
| `frida` 字符串出现在 maps | 用 `frida-gadget` 改名注入，或 patch 掉检测函数 |
| 线程名 `gum-js-loop` / `gmain` | gadget 模式下改名；或 hook `pthread_getname_np` |
| 端口 27042/27043 | 改端口 |
| `D-Bus` 特征 | 用 gadget（无端口） |
| Java 层 `XposedHelpers` / `de.robv.android.xposed` 反射 | hook `Class.forName` 过滤 |
| `android.os.Debug.isDebuggerConnected` | hook 返回 false |
| 内存中出现 `libfrida` 段 | gadget 改名为 `libsystem_helper.so` 之类 |

## 五、代码混淆与还原

### 5.1 常见手法

| 手法 | 表现 | 还原 |
|---|---|---|
| 花指令 | 插入垃圾字节/永不执行分支 | 用 r2 的 `aaaa` + 手工 `nop` 掉 |
| 控制流平坦化（OLLVM） | 一个 `switch` 状态机包住所有块 | 跟状态变量做符号执行（angr/Triton）或手工模板匹配 |
| 指令替换 | `a+b` → `-(~a- b)` | 让反编译器算回原式；符号化简 |
| 字符串加密 | 运行时解密，静态全是乱码 | hook 解密函数，dump 返回值 |
| 间接跳转表 | `jmp [table + i*4]` | 静态列出表内容，恢复 switch |
| 常量编码 | AES key 被 XOR | 找 XOR 循环，写脚本批量解 |
| VM 化（VMProtect） | 大量 handler + dispatch | 放弃全还原，走行为 hook |

### 5.2 字符串解密的标准打法

1. 静态找到解密函数（特征：输入一段字节，输出可打印串；常见 `sub_XXXX` 被几十处调用）。
2. Frida `Interceptor.attach` 在 `onLeave` 读返回值：

```javascript
const f = Module.getBaseAddress("libx.so").add(0x1234);
Interceptor.attach(f, {
  onLeave(r) {
    try { console.log(r.readUtf8String()); } catch(e) {}
  }
});
```

3. 或直接在 `onEnter` 处把参数指向的 buffer 在 `onLeave` 后读一遍。
4. 更省事的：批量扫所有导出/函数，凡返回 `char*` 且内容可打印的都打出来。

### 5.3 OLLVM 的实用主义

- 先跑 `deflat`（Ghidra 插件）或 `D810`（IDA 插件），能自动还原一部分平坦化。
- 还原不了的部分：**不要还原**，直接定位"接收输入的块"和"返回结果的块"，中间当成黑盒，改两头。

## 六、完整性自校验

这是"改完就崩"的最常见原因。

| 类型 | 表现 | 处理 |
|---|---|---|
| 文件 CRC | 启动/切页时校验自身 | 找校验函数，把结果强制相等，或把 CRC 常量改成改后文件的值 |
| 代码段哈希 | 对 `.text` 做 SHA | 同上；或 hook 哈希函数返回预期值 |
| 内存 CRC | 定期扫自己 | patch 掉定时器线程；或在比较处改标志 |
| 签名验证 | Windows Authenticode / APK 签名 | Windows 可 patch `WinVerifyTrust` 返回 0；APK 重签名后校验会变，需一并 patch 校验逻辑 |
| 多点校验 | 一个功能多处判断 | 用 `07` 的"多点校验排查表" |

**开发期自检**：改完后在干净环境跑 30 分钟不崩、重启后仍生效，才算过。
---

> 作者：@assbl777　|　频道：@aits666
