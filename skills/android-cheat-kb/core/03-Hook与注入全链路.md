# 03 Hook 与注入全链路

> **适用版本**：ShadowHook 1.0.x / Dobby 滚动（记录提交哈希）/ ART 8–16　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：目标 so 已定位；注入权（root 或 Zygisk 或同 uid 调试）

## 原理

Hook 的本质是**劫持控制流**。三个层次从上到下：Java 层（改 `ArtMethod` 入口）、native 导入层（改 GOT）、native 代码层（改指令 / 断点）。选择顺序：能改 GOT 就不 inline，能 Java 就不 native 汇编，越靠上越稳。

## 1. 注入（把代码放进进程）

### 1.1 ptrace 注入标准 9 步

```text
1  pid = 找到目标（[01](01-侦察-进程与内存地图.md)）
2  PTRACE_ATTACH → waitpid(WUNTRACED)
3  PTRACE_GETREGSET(NT_PRSTATUS) 保存全部寄存器
4  在目标栈上布置调用：写 "/data/local/tmp/libcheat.so" 字符串
5  找 __loader_dlopen / dlopen 地址（读 /proc/pid/maps 里的 libdl.so + 符号偏移）
6  mmap 一段可执行内存（走 remote syscall: x8=SYS_mmap, x0..x5 参数, svc #0）
7  写入 shellcode（调用 dlopen），设 PC = shellcode，PTRACE_CONT
8  waitpid 捕获 SIGSTOP/SIGSEGV，读返回值（so 句柄）
9  PTRACE_SETREGSET 恢复寄存器 → PTRACE_DETACH
```

关键代码骨架（详见 `templates/02-ptrace-inject`）：

```c
#define _GNU_SOURCE
#include <sys/ptrace.h>      // ptrace / PTRACE_*
#include <sys/uio.h>         // struct iovec
#include <sys/wait.h>        // waitpid
#include <sys/syscall.h>     // SYS_mmap
#include <sys/mman.h>        // PROT_* / MAP_*
#include <asm/ptrace.h>      // struct user_pt_regs（bionic 在此声明）
#include <linux/elf.h>       // NT_PRSTATUS

struct user_pt_regs regs;
struct iovec io = { &regs, sizeof regs };
int st = 0;
ptrace(PTRACE_GETREGSET, pid, (void*)NT_PRSTATUS, &io);

// 远程 syscall：x8 = syscall 号，x0..x5 = 6 个参数；PC 必须先指向目标里的 "svc #0" 指令
regs.regs[8] = SYS_mmap;              // x8 = syscall no
regs.regs[0] = 0;                     // addr
regs.regs[1] = 0x1000;                // len
regs.regs[2] = PROT_READ|PROT_WRITE;  // 先不带 PROT_EXEC，见下方注
regs.regs[3] = MAP_PRIVATE|MAP_ANONYMOUS;
regs.regs[4] = (uint64_t)-1;          // fd = -1（ANONYMOUS 下忽略，但必须给）
regs.regs[5] = 0;                     // offset，必须为 0，否则 EINVAL
ptrace(PTRACE_SETREGSET, pid, (void*)NT_PRSTATUS, &io);
ptrace(PTRACE_CONT, pid, 0, 0);  waitpid(pid, &st, 0);
```

<!-- fix: 原代码块无任何 include，`struct user_pt_regs` / `struct iovec` / `NT_PRSTATUS` / `SYS_mmap` 全部未定义，`&st` 也是未声明变量；已用 NDK r30 aarch64 实测，缺 include 时编译直接失败。 -->
<!-- fix: 原代码只设 x0..x3，漏了 mmap 的 x4(fd)/x5(offset)；x5 为野值时内核返回 EINVAL。 -->
<!-- fix: 原代码没有设置 PC 指向 `svc #0`，PTRACE_CONT 只会从原 PC 继续执行，syscall 根本不会发生。 -->

三个必须补的现场操作：

- **PC 落点**：远程 syscall 要求 PC 指向目标进程里一条 `svc #0` 指令（可从 libc 的 `syscall()` 里取），返回后 x0 即返回值；先备份全部寄存器，用完 `PTRACE_SETREGSET` 还原。
- **`PROT_EXEC` 与 SELinux**：Android 10 起，`targetSdk≥29` 的应用进程对匿名可写内存加 `PROT_EXEC` 会撞 `execmem` 检查，`mmap`/`mprotect` 返回 `EPERM`。实践中改为 `memfd_create` 后经文件映射取执行权，或把 shellcode 写进已有可执行段。
- **线程全停**：见下表"线程暂停"一行，只停一个线程时其余线程仍在跑，写内存会撞到不一致状态。

> **待实测**：目标 ROM 上匿名 `PROT_EXEC` 的真实返回（`EPERM`/`ENOMEM`/成功）。方法：在目标进程内分别用 `mmap(PROT_READ|PROT_WRITE|PROT_EXEC)` 与 `memfd_create` + `mmap(PROT_EXEC)` 各试一次，记录 `errno` 与 `avc: denied { execmem }` 日志，逐 Android 版本登记。

| 坑 | 说明 |
|---|---|
| `dlopen` 的 caller 归属 | 优先 `__loader_dlopen(path, flags, caller_addr)`，`caller_addr` 传调用点的映射地址；该符号由 bionic 导出但 NDK 头文件未声明，需自行写原型 | <!-- fix: 原文把它记成「Android 10+ 的签名差异」；实际是 bionic 内部符号（NDK 不声明），与 Android 10 无关 -->
| 命名空间隔离 | Android 8+ linker namespace，注入 so 走 `android_dlopen_ext` + `ANDROID_DLEXT_USE_NAMESPACE` 才能拿到游戏 so 的符号 |
| SELinux | `dlopen` 目标文件需在允许域内可读，`/data/local/tmp` 常被拒 → 放 `/data/adb/modules/<mod>/` 或注入后内存加载（[launch/11](../launch/11-内存加载器.md)） |
| 线程暂停 | 只停主线程会让其他线程继续跑并触发 ANR/检测，用 `PTRACE_SEIZE` + `PTRACE_INTERRUPT` 全停再挑一个注入 |

### 1.2 时序选择

| 时机 | 手段 | 适用 |
|---|---|---|
| 进程创建前 | Zygisk `preAppSpecialize` | Java 层 hook、替换 Application |
| 进程启动后、引擎初始化前 | Zygisk `postAppSpecialize` + hook `android_dlopen_ext` | 抓 `libil2cpp.so` 加载完成瞬间 |
| 引擎初始化后 | hook `il2cpp_init` 返回点 / `JNI_OnLoad` | native 数据已就绪，改内存最安全 |
| 进入对局 | hook `SceneManager.LoadScene` / `UGameEngine::LoadMap` | 每局重置状态 |

## 2. GOT/PLT 覆写

```c
// 解析 .rela.plt / .rela.dyn，返回符号对应的 GOT 槽地址；实现略
void **elf_find_got(void *handle, const char *sym);

static int hook_got(void *handle, const char *sym, void *rep, void **orig) {
    void **slot = elf_find_got(handle, sym);
    if (!slot) return -1;
    uintptr_t pg = (uintptr_t)slot & ~(getpagesize() - 1);
    int old_prot = PROT_READ | PROT_WRITE;   // 真实原权限从 /proc/self/maps 或段 p_flags 取
    if (mprotect((void*)pg, getpagesize(), PROT_READ | PROT_WRITE) != 0) return -1;
    *orig = *slot; *slot = rep;
    __builtin___clear_cache((char*)slot, (char*)slot + 8);
    mprotect((void*)pg, getpagesize(), old_prot);   // 还原为原权限，不要一律降成 PROT_READ
    return 0;
}
```

<!-- fix: `elf_find_got` 原文直接调用但未声明，C99 起为隐式声明硬错误（NDK r30 实测报错）；补上前置声明。 -->
<!-- fix: 原文无条件把页还原成 `PROT_READ`；`.got` 常态是 RW，只有 full RELRO 的 `.got.plt` 才是 R，一律降权会破坏后续写入/延迟绑定。 -->

| 限制 | 后果 |
|---|---|
| 只对**跨模块**调用生效 | 模块内部直接调用（`bl` 到同 so 内函数）拦不住 |
| RELRO 只读 | 必须临时 `mprotect`，还原越快越好 |
| 符号被 `-Bsymbolic` 绑定 | GOT 里已是最终地址，覆写无效 → 改 inline |

## 3. Inline Hook（ARM64）

最小可行：函数头 16 字节换成跳板。

```asm
; 原函数头 16B 备份到 trampoline，trampoline 尾部跳回 +16
ldr x16, #8        ; 50 00 00 58  = 0x58000050（ldr x16, #8）
br  x16            ; 00 02 1F D6  = 0xD61F0200（br x16）
.quad <hook_addr>  ; 8 字节绝对地址，位于 +8，正好是 ldr 的 literal 目标
```

<!-- fix: 原文写作 `8F 00 00 58`，那是 `ldr x15, #16`（Rt=15、imm19=4）：会把 +16 处的值读进 x15，然后 `br x16` 跳到未初始化的 x16 → 必崩。已用 aarch64 汇编器核对：`ldr x16, #8` 的正确编码是 0x58000050。 -->

```c
#include <stdint.h>
#include <string.h>

int inline_hook(void *target, void *hookfn, void **trampoline) {
    uint8_t patch[16] = {0x50,0x00,0x00,0x58, 0x00,0x02,0x1F,0xD6};   // ldr x16,#8 ; br x16
    uint64_t dest = (uint64_t)hookfn;
    memcpy(patch + 8, &dest, 8);          // 用 memcpy：patch+8 不保证 8 字节对齐
    // 1) 目标页临时改为 RW（写代码不需要 X，避免留下 rwx 段）
    // 2) 备份原 16B 到可执行 trampoline，尾部追加 "跳回 target+16"
    // 3) 写 patch + clear_cache
    // 4) 还原页权限为 R|X
    return 0;
}
```

<!-- fix: 同步修正 patch 字节（原 0x8F 同上）；原 `*(uint64_t*)(patch+8) = ...` 在未对齐地址上做 8 字节存储属 UB，改用 memcpy。 -->

| 点 | 要求 |
|---|---|
| PC 相对指令 | 若原头部含 `adrp/add`/`ldr literal`，搬移时必须重算（用 ShadowHook/Dobby 代劳） |
| 并发 | 写指令期间其他线程可能在执行该函数 → 用 `mprotect`+原子 8 字节写，或选在无调用窗口 |
| icache | ARM64 必须 `__builtin___clear_cache`，否则执行旧指令 |
| BTI（ARMv8.5+，且系统启用分支保护） | 目标含 `bti c` 时跳板需以 `bti` 开头，否则触发 SIGILL；未启用 BTI 的设备无此约束 | <!-- fix: 原文写成「Android 15+」的必然行为；BTI 是否生效取决于硬件与系统开关，不是版本硬门槛 -->

生产环境直接用成熟库：

```c
#include "shadowhook.h"
void *stub = shadowhook_hook_sym_name("libil2cpp.so", "il2cpp_init", my_init, (void**)&orig_init);
// 失败：shadowhook_get_errno() 取错误码（0 表示成功），shadowhook_to_errno() 转 errno
```

<!-- fix: ShadowHook 的错误码 API 是 `shadowhook_get_errno()`，没有 `shadowhook_last_errno()` 这个函数（该名字是臆造）。 -->

## 4. Java 层 Hook（ART）

三种落点：

| 落点 | 做法 | 稳定性 |
|---|---|---|
| `ArtMethod` 入口替换 | 把目标方法的 `entry_point_from_quick_compiled_code` 指向自己的桥 | 高，需按 ART 版本取偏移 |
| `Instrumentation` | 改 ART `Instrumentation` 的 transform/deoptimize 逻辑 | 高，需框架支持（LSPosed 主路径在 `ArtMethod` 层，不走这里） <!-- fix: 原文称这是「LSPosed 用的路子」，与 ref 04-Xposed与LSPosed架构 不符（libxposed native 库改的是 ArtMethod 实现） --> |
| JNI 方法注册 | hook `RegisterNatives`，把自己实现注册进去 | 高，只对 native 方法生效 |

`ArtMethod` 偏移按 ART 版本查表（跨版本必须实测）：

```text
Android 8–10    入口字段偏移按版本实测（ref 给 sdk≥26 的示意值 0x20，不可照抄）
Android 11–13   布局变化，偏移重新实测；不想跟版本就走 JNI 表 / libxposed
Android 14–16   校验字段更多，优先用 libxposed API，不手写偏移
```

<!-- fix: 原文把 0x20 当既成事实（「在 ArtMethod + 0x20 附近」），ref 04-Hook系统/02 明确标注 0x18/0x20/0x28 均为示意值并要求实测；已改为方法描述。 -->

> **待实测**：`ArtMethod` 的 `entry_point_from_quick_compiled_code` 偏移。方法：在目标版本上取两个已知方法的 `ArtMethod` 地址做内存 diff，定位指向 `libart.so` 或 AOT 区间的指针字段；对 Android 8/10/12/14/16 各记一次设备与偏移值。

判断一个 `ArtMethod` 是否已被 hook 的经典手法（反作弊也在用）：比较 `entry_point` 是否落在 `libart.so` 或 AOT 区间之外。

## 5. 双栈联动（推荐架构）

```text
Zygisk 模块（Java 侧）
  └ postAppSpecialize → System.loadLibrary("cheat_core")
        └ JNI_OnLoad
              ├ hook android_dlopen_ext  → 抓 libil2cpp 加载完成
              ├ inline hook 引擎函数     → 拿数据/改判定
              └ JNI 回调 Java            → 改 UI、读 Java 字段
```

双栈的价值：Java 侧拿 `Activity`/`Surface`/`InputEvent`，native 侧拿实体与矩阵，互相补位。

## 检测面（Hook 自身痕迹）

| 痕迹 | 检测方式 | 收敛手段 |
|---|---|---|
| 代码段被改 | `.text` CRC、`/proc/self/maps` 中 `rwx` 页 | 改完还原权限；用 `mprotect` 后立刻 `PROT_READ\|PROT_EXEC` | <!-- fix: 原表内 `PROT_READ\|PROT_EXEC` 竖线未转义，该行会被拆成 5 列 -->
| GOT 被改 | 遍历重定位表比对 | 只改冷门符号，或改完用 `mremap` 影子页 |
| 线程名 | 扫描 `/proc/self/task/*/comm` | 线程名伪装成游戏/系统线程名 |
| `dlopen` 记录 | hook `android_dlopen_ext` 记录调用者 | 走内存加载（自己映射 ELF，不经过 linker 的 `dlopen` 入口） | <!-- fix: 原文「零 dlopen」过于绝对，内存加载器内部仍可能调用 linker 接口 -->
| Java 栈 | `Thread.getStackTrace()` 出现自家包名 | 类名混淆、栈帧伪造（见 [ref 08-Hook框架自身隐藏](../ref/芊羽Android知识库/专题/Root检测与对抗/02-规避手法/08-Hook框架自身隐藏.md)） <!-- fix: 原文指向 core/04 §3，但该节讲的是调试与线程痕迹，没有 Java 栈内容 --> |
| 未知 so | `maps` 里出现非白名单 so | 内存加载器 / 伪装成系统 so 路径 |

深层检测矩阵见 [ref：Hook 检测与反制矩阵](../ref/芊羽Android知识库/专题/Root检测与对抗/04-Hook系统/07-Hook检测与反制矩阵.md)。

## 验收

- `inline_hook` 对目标函数生效，且被 hook 函数原逻辑可通过 trampoline 正常调用（返回值一致）；
- hook 前后 `maps` 中无 `rwx` 残留；
- 连续 30 分钟游戏内无 SIGSEGV / SIGILL；
- Java hook 在目标 ART 版本上 `getStackTrace` 命中自家帧（说明生效），且该帧可被隐藏。

## 关联

- 注入形态 → [launch/05 so 注入](../launch/05-so注入.md)、[launch/04 Zygisk](../launch/04-Zygisk模块.md)、[launch/11 内存加载器](../launch/11-内存加载器.md)
- 分层理论 → [ref Hook 系统](../ref/芊羽Android知识库/专题/Root检测与对抗/04-Hook系统/README.md)
- 隐藏 → [04 反检测](04-反检测与隐蔽工程.md)
