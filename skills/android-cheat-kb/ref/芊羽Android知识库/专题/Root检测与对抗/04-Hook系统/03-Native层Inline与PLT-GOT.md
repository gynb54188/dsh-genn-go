# Native 层 Inline 与 PLT-GOT

<!-- freshness -->

> **适用版本**：android-inline-hook v2.0.1 / Dobby 滚动发布　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：Dobby 无版本 tag，需记录提交哈希

## 两种 native Hook

| 方式 | 改什么 | 优点 | 缺点 |
| --- | --- | --- | --- |
| GOT／PLT 覆写 | 导入表项 | 实现简单、不改代码 | 只对跨模块调用有效 |
| Inline patch | 函数开头字节 | 对所有调用有效 | 需处理指令长度与 PC 相对 |

## PLT 与 GOT

ELF 动态链接的程序通过 PLT 跳板调用外部函数：

```text
调用方 → PLT[n] → GOT[n] → 实际函数地址
```

GOT 是可写数据段。把 `GOT[n]` 改成自己的函数地址，所有经过该 PLT 的调用都会跳到自己的实现。

```c
#include <dlfcn.h>
#include <sys/mman.h>
#include <stdint.h>

static void **find_got_entry(void *handle, const char *symbol) {
    // 实际实现需解析 ELF 的 .rela.plt / .rela.dyn
    // 这里给出思路：遍历重定位表，匹配符号名，返回对应 GOT 槽地址
    return nullptr;
}

int hook_plt(void *handle, const char *symbol, void *replacement, void **original) {
    void **slot = find_got_entry(handle, symbol);
    if (!slot) return -1;

    // GOT 通常只读，需改页权限
    long page = (long) slot & ~(getpagesize() - 1);
    if (mprotect((void *) page, getpagesize(), PROT_READ | PROT_WRITE) != 0)
        return -1;

    *original = *slot;
    *slot = replacement;
    __builtin___clear_cache((char *) slot, (char *) slot + sizeof(void *));
    return 0;
}
```

关键点：

| 点 | 说明 |
| --- | --- |
| `mprotect` | GOT 在 `RELRO` 段，默认只读 |
| 备份原值 | 需要调用原函数时用 |
| 清除指令缓存 | ARM 上必须 |
| 只对导入符号有效 | 模块内部调用不走 GOT |

最后一条是硬限制：`libc` 内部调用 `open` 不经过 PLT，GOT 覆写拦不到。

## Inline Hook

改函数开头的机器码，跳到自己的实现，再跳回原函数剩余部分。

ARM64 的最小实现：

```c
// ARM64: B <offset> 是 4 字节，偏移范围 ±128 MB
// 目标地址太远时需先跳到 trampoline
static void write_branch(void *from, void *to) {
    uint32_t *p = (uint32_t *) from;
    int64_t offset = ((uint8_t *) to) - ((uint8_t *) from);
    // B 指令：opcode 000101，imm26 = offset/4
    uint32_t insn = 0x14000000 | ((offset >> 2) & 0x03FFFFFF);
    *p = insn;
    __builtin___clear_cache((char *) from, (char *) from + 4);
}
```

完整实现需要：

| 步骤 | 内容 |
| --- | --- |
| 1 | 备份被覆盖的原始指令（至少 4 字节，可能更多） |
| 2 | 分配 trampoline 内存（可执行） |
| 3 | 在 trampoline 里放原始指令 + 跳回原函数偏移处 |
| 4 | 写入跳转指令 |
| 5 | 处理 PC 相对指令（`ADRP`、`LDR literal`、`B`） |

第 5 步是最难的部分。若函数开头是 `ADRP x0, #page` 这类 PC 相对指令，把它搬到 trampoline 后计算结果会变，必须重定位。

## 现成库

| 库 | 特点 |
| --- | --- |
| Dobby | 跨架构，支持 ARM64／x86_64，指令重定位较完整 |
| bhook | 轻量，Android 专用 |
| ShadowHook | 字节跳动开源，支持 inline 与 PLT |
| xHook | 阿里开源，PLT 为主 |

以 Dobby 为例：

```cpp
#include "dobby.h"

static int (*orig_open)(const char *, int, ...) = nullptr;

static int fake_open(const char *path, int flags, ...) {
    if (path && strstr(path, "magisk")) {
        errno = ENOENT;
        return -1;
    }
    va_list ap; va_start(ap, flags);
    int mode = va_arg(ap, int); va_end(ap);
    return orig_open(path, flags, mode);
}

void install() {
    DobbyHook((void *) open, (void *) fake_open, (void **) &orig_open);
}
```

`DobbyHook` 内部完成备份、trampoline、重定位与写入。

## 构造函数注入

在目标进程加载自己的库后立即安装 Hook：

```cpp
__attribute__((constructor))
static void on_load() {
    install();
}
```

注入方式决定 `constructor` 何时执行：

| 注入方式 | 时机 |
| --- | --- |
| `LD_PRELOAD` | 进程启动时，早于 `main` |
| `dlopen` | 调用时 |
| Zygisk 模块 | 进程 fork 后、应用代码执行前 |
| gadget | APK 加载库时 |

`LD_PRELOAD` 在 Android 上对普通应用不可用（受 `execve` 限制），主要见于 native 可执行文件与调试场景。

## 检测与反制

| 检测 | 原理 |
| --- | --- |
| 代码段哈希 | inline patch 改了字节 |
| GOT 表项比对 | 与 `dlsym` 返回值不一致 |
| 函数开头字节检查 | 是否以合法指令开始 |
| `mprotect` 审计 | 代码页被改为可写 |

第三项最直接：

```c
// 检查函数开头是否为预期的指令
uint32_t first = *(uint32_t *) target;
if ((first & 0xFC000000) == 0x14000000) {
    // 是 B 指令，说明被 inline hook
}
```

反制见 [Hook 检测与反制矩阵](07-Hook检测与反制矩阵.md)。

## 选择建议

| 场景 | 推荐 |
| --- | --- |
| 拦截 libc 调用 | inline（GOT 拦不到内部调用） |
| 拦截某个库的导出函数 | GOT 更快更安全 |
| 需要跨架构 | Dobby／ShadowHook |
| 教学与验证 | 先 GOT，再 inline |

[ELF 与动态链接](https://man7.org/linux/man-pages/man5/elf.5.html) · [Dobby](https://github.com/jmpews/Dobby) · [ShadowHook](https://github.com/bytedance/android-inline-hook) · [下一篇：Xposed 与 LSPosed 架构](04-Xposed与LSPosed架构.md)
