# 逆向 so 定位反作弊检测点

> **适用版本**：Android 8.0–16；ARM64 ELF（aarch64）；NDK r30（30.0.16248370）已验证，Frida 具体版本待核实　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：已按 [core/01](../core/01-侦察-进程与内存地图.md) 拿到 pid 与模块基址；有 root 或可注入；本地备 rizin/Ghidra 与 lldb 或 Frida

## 原理

反作弊 so 里真正要紧的只有三段：**取证据 → 判定 → 上报**。检测函数的形状高度固定：打开文件或调一次 syscall 拿到事实，与期望值比一次，把布尔塞进全局结构或直接返回。逆向的目的是把这三段边界切出来，之后绕过是"改那一次比较"，不是"猜哪里在检测"。

| 段 | 形态 | 逆向落点 |
|---|---|---|
| 取证据 | `openat`/`read`、`syscall` 直调、`__system_property_get`、`ptrace` | 导入表 + 字符串 |
| 判定 | 与常量或白名单比较、CRC 循环、链表遍历 | 循环形状 + 比较指令 |
| 上报 | 写全局结构、`pthread_create` 起的线程、`send`/`SSL_write` | 全局变量写点 + 线程入口 |

准入判据只有一条：**断点上能证明某函数读了证据，且它的返回值改变了下游行为，才算检测点**。做不到的记"疑似"，不进绕过表。一个 so 里可能有几十个"像检测"的函数，接到上报链上的通常只有个位数——**先找上报、再回推判定**，比从字符串正向找快一个数量级。

## 1. 反作弊载体的识别
### 1.1 静态清单（APK 侧）
```bash
unzip -l base.apk | grep -E '\.so$'
readelf -d lib/arm64-v8a/lib<ac>.so | grep NEEDED; readelf -sW lib/arm64-v8a/lib<ac>.so | grep -c JNI_OnLoad
```
反编译后搜 `loadLibrary`、`System.load(`、以及被拼接的字符串常量。判读要点是**加载点所在类的包名**——同一 so 从 `com.<厂商>.` 包加载，比它自己叫什么可靠得多。命名规律只作线索：`lib<前缀><模块>.so` 无版本后缀多为厂商 SDK 主体；词根含 `sec`/`ac`/`guard`/`shield` 多为反作弊专用（词根会换）；短随机名、高熵名、`.dat`/`.bin` 后缀多为改名藏匿；与游戏同目录但 `DT_NEEDED` 无人引用 → 运行期 `dlopen`；只有 `JNI_OnLoad`、几乎无 JNI 导出 → 纯 native 自注册。

> **待实测**：本目标 so 的实际命名与加载点。方法：`unzip -l` 列全部 `.so` → 各算 `sha256sum` 与段数 → 只对"`DT_NEEDED` 无人引用 + 有 `JNI_OnLoad`"的进 §2；把包名、so 名、哈希、段数登记进 profile。

### 1.2 运行时定位（maps）
```bash
adb shell su -c 'grep -v -E "/(system|apex|vendor)/" /proc/<pid>/maps' | awk '{print $6}' | sort -u
adb shell su -c 'awk "\$2 ~ /w/ && \$2 ~ /x/" /proc/<pid>/maps'      # rwx 页
adb shell su -c 'awk "\$6 == \"\"" /proc/<pid>/maps' | head -20      # 无 path 的可执行段
```

| 判据 | 采集 | 判读 |
|---|---|---|
| 路径不在 `/system`、`/apex`、`/vendor`、自身 `/data/app/` | 第一条 | 第三方 so，逐个定性 |
| `rwx` 页、无 path 的 `r-xp` 大段 | 第二、三条 | 自改页/解壳残留；JIT 与内存加载都可能，需排除引擎 JIT |
| 同 so 段数异常多、`r-xp` 巨大 | `awk '{print $6}' \| sort \| uniq -c` | 壳的典型特征 |

`maps` 只给候选集，**加载者信息才是硬证据**：注入一个只记录 `android_dlopen_ext(path, flags, caller)` 的模块，把 caller 落到模块上，就能反推是 Java 层 `loadLibrary` 还是 native 内部 `dlopen`。

### 1.3 `JNI_OnLoad` 注册表与时序
```text
1  readelf -sW lib<ac>.so | grep -i jni_onload      # 动态符号里通常有一条
2  在 JNI_OnLoad 入口下断：x0 = JavaVM*，x1 = reserved；跟到 GetEnv 后的 RegisterNatives
3  第三个参数是 JNINativeMethod 数组，元素 {name, sig, fnPtr} → Java 侧类名与方法名
4  fnPtr 即 native 方法入口，与 §2.2 的 xref 结果对齐
```
fnPtr 列表是该 so 暴露给 Java 的全部入口，检测只可能在其中或它们调到的函数里；方法名含 `check`/`verify`/`risk` 只是线索。时序判读三条：AC so 早于引擎 so 加载 → 检测不依赖游戏数据；`pthread_create` 早于首帧 → 检测线程常驻；每局开始线程数突增 → 绕过要跟着重置。

> **待实测**：AC so 与引擎 so 的加载先后、检测线程建立时机。方法：注入只记录 `android_dlopen_ext` 与 `pthread_create` 时间戳、不改任何逻辑，跑完一局导日志。改逻辑会污染时序，这步必须纯净。

## 2. 静态分析流程
### 2.1 预处理与壳判定
`file` + `readelf -hW` 看 `Class`/`Machine`/`Entry`，`readelf -lW | grep LOAD` 看入口是否落在第一个 `PT_LOAD` 之外，`readelf -sW | wc -l` 判断是否 stripped。壳的静态特征：`e_entry` 落在异常段、第一个 `PT_LOAD` 无执行权限、`.text` 熵接近随机、导入表被裁到只剩 `mprotect`/`mmap`/`memcpy` 几个。命中任两条先脱壳，别硬读。

### 2.2 字符串交叉引用
```bash
strings -a -t x lib<ac>.so | grep -iE 'frida|magisk|/data/adb|TracerPid|gum|gadget|/proc/self'
rizin -2qc 'aaa; izz~frida' lib<ac>.so
rizin -2qc 'aaa; axt @ <字符串虚拟地址>' lib<ac>.so
```
IDA/Ghidra 里直接看 xref。三个坑：字符串可能栈上逐字节构造（`movz`/`movk` 拼立即数），搜不到不等于没有 → 改搜**谁调了 `__system_property_get`/`openat`**，从调用点反找常量；可能加密后解密到栈上，只有解密函数附近有 xref → 找 `xor` 循环加长度常量；xref 几十条时先按"所在函数是否被 `JNI_OnLoad` 注册表或 `pthread_create` 引用"过滤，剩下的才读。

### 2.3 导入表

| 导入符号 | 指向的检测 | 备注 |
|---|---|---|
| `open`/`openat`/`fopen` | 读 `/proc`、读文件 | 最泛，必须看参数字符串 |
| `access`/`faccessat` | 路径存在性白名单 | bionic 里 `access` 常落到 `faccessat` |
| `stat`/`lstat`/`statx` | 时间戳、大小、inode 比对 | 常与"包名目录"一起用 |
| `__system_property_get` | `ro.*`、`init.svc.*` | 属性面检测主入口 |
| `ptrace`/`syscall` | 反调试；直调绕 libc hook | `ptrace` 用于 `TRACEME`；`syscall` 说明它不信任 libc |
| `pthread_create`/`dl_iterate_phdr` | 起检测线程；模块枚举比对 | 前者第三参数即线程入口，后者常与基址计算绑一起 |

### 2.4 检测线程与 `syscall` 直调
`pthread_create(&t, NULL, entry, arg)` 的第三参数就是入口，取 xref 后读函数体。判据四中三即可定性为周期检测线程：入口**无返回值使用者**、**栈帧小**、循环里有 `nanosleep`/`usleep`、循环条件读一个全局 `volatile` 标志。`syscall` 直调的特征是函数体内**没有对 libc 的 `bl`**，只有 `mov x8, #<imm>` 紧跟 `svc #0`；`imm` 是 syscall 号，去目标 NDK 的 `asm/unistd.h` 查 `__NR_*` 对照，**不要背数字**（架构与版本会变）。这类调用绕过全部 libc hook，§5 的用户态方案对它无效，只能下沉内核或改指令。

## 3. 关键检测函数族识别特征表

| 检测族 | 静态特征 | 动态确认点 | 误报来源 |
|---|---|---|---|
| `TracerPid` 读法 | `/proc/self/status` 字符串 + `fopen`/`openat` + 找 `TracerPid:` 前缀 + `atoi` | 断在解析处，看返回值是否恒 0 | 游戏自己也读 status 取内存信息 |
| `maps` 扫描循环 | `/proc/self/maps` + `fgets`/`read` 循环 + 多次 `strstr` | 循环体内下断，看 `strstr` 的 needle 指针 | 引擎/崩溃上报也扫 maps |
| 内联 CRC | 无字符串、大循环、`eor`/`crc32` 类指令、读自身代码段地址 | 断在循环出口，比对结果与文件哈希 | 资源校验、网络包校验 |
| `dl_iterate_phdr` 比对 | 导入该符号 + 回调函数 + 遍历 `dlpi_name` | 回调里下断，看 `dlpi_name` 集合 | 崩溃捕获库（backtrace） |
| frida 端口/线程名 | 字符串 `frida`/`gum`/`gmain`，或 `socket`+`connect` 到回环 | 断在 `connect` 后看目标端口 | 正常应用的本地 socket |
| `ptrace(TRACEME)` | 导入 `ptrace`，参数常量 0 | 断在调用后看 `x0` 是否为 -1 | 几乎只有反调试用 |
| `getprop` 系列 | `__system_property_get` + `ro.`/`init.svc.` 前缀 | 断在调用后读缓冲区内容 | 读取自身配置项 |
| `access("/data/adb/…")` | `access`/`faccessat` + 路径常量 | 断在调用前读 `x0` 指针 | 文件缓存、插件目录检查 |
| `stat` 时间戳比对 | `stat`/`statx` + `st_mtime`/`st_ctime` 字段访问 | 断在比较指令前读两侧操作数 | 热更新校验、资源加载 |

> **待实测**：上表每族在本目标 so 里**是否真实存在**。方法：按 §2.2 对每族特征字符串做一次 xref，命中记"候选"；候选必须过 §4 断点验证才转"确认"。禁止把 xref 命中直接写成"该 so 检测了 X"。

## 4. 动态验证
### 4.1 下断点
```javascript
// 偏移一律待实测：先用 §2 的 xref 得到函数起始，再减去模块基址
const base = Module.findBaseAddress("lib<ac>.so");
Interceptor.attach(base.add(0x0000), {              // 偏移待实测
  onEnter() { this.bt = Thread.backtrace(this.context, Backtracer.ACCURATE); },
  onLeave(r) { console.log("ret=" + r, "depth=" + this.bt.length); }
});
```
Frida 本身可能被扫（§3 第五行）。**先用 lldb 验证假设，确认后再换 Frida 做批量**：`breakpoint set -a <模块基址+偏移>`，再 `breakpoint command add` 打 `register read x0 x1 x2` 与 `thread backtrace -c 6`，一路 `continue`；lldb 不经 Frida 的注入链，不会被 frida 检测误伤。

### 4.2 确认判据

| 判据 | 通过条件 | 不通过说明 |
|---|---|---|
| 入参/返回 | 断点处能看到证据路径/属性名/syscall 号，且返回值与"设备实际状态"一致（干净=0，脏=1） | 看不到证据 → 只是工具函数；值域不符 → 不是判定函数 |
| 下游 | 改返回值后某全局字段或网络包跟着变 | 无下游 → 死代码或旧版本残留 |

### 4.3 返回值篡改的最小实验
单变量、五步，缺一步结论作废：

```text
1 基线：不挂任何东西跑 5 分钟，记游戏行为（正常/异常的具体表现）
2 只挂 Interceptor 不改返回值 → 立刻异常，则是"存在即检测"（扫线程/端口），换 §5 对应行
3 只改返回值（onLeave 里 ret.replace(0)）→ 异常消失，说明该函数在判定链上
4 还原返回值 → 异常必须复现；不复现说明第 3 步是巧合（时序/网络抖动）
5 换第二个独立入口（§1.3 的另一个 fnPtr）重复 3–4，两次都成立才算确认
```

未 attach 时正常、attach 后立即异常、且目标函数零命中——这是反调试而非逻辑检测，分流到 `ptrace`/`TracerPid`/线程名三行，见 [ref 02-09 反调试与反分析对抗](../ref/芊羽Android知识库/专题/Root检测与对抗/02-规避手法/09-反调试与反分析对抗.md)。

## 5. 绕过写法对照表

| 检测 | 用户态绕过（hook 返回固定值） | 内核态绕过（改 seq_file 输出） | 无痕绕过（硬件断点） | 失效条件 |
|---|---|---|---|---|
| `TracerPid` | hook `fopen`/`read` 过滤该行 | 改 `proc_pid_status`，并同时改 `task->parent` 与 ptrace 标志位 | 断在解析处改寄存器 | 检测改 `syscall` 直调读 status |
| `maps` 关键字 | hook `fopen`+`fmemopen` 过滤行 | 改 maps 的 `seq_file` 输出（挂 `show_map`/`proc_pid_maps_op`；符号名逐内核版本不同，先从 `/proc/kallsyms` 确认） | 断在 `strstr` 前改 needle | 检测走 `openat` 直调或读 `/proc/self/map_files` |
| 匿名可执行段 | 用完降权为 `R\|X` | 同上，过滤无 path 行 | 不改权限，断点拦判定 | 检测统计 `r-xp` 无 path 段数量 |
| 内联 CRC | hook 校验函数返回基线值 | 不改（CRC 读的是内存字节） | 断在循环出口写正确值 | 校验覆盖到 hook 点自身 → 被检出 |
| `dl_iterate_phdr` | hook 该符号，回调里跳过自家条目 | 不改（链表与内核无关） | 断在回调里改 `dlpi_name` | 检测另走 `link_map` 遍历 |
| frida 端口 | hook `connect` 返回 `ECONNREFUSED` | 改 `/proc/net/tcp` 输出 | 不用 frida，改用 lldb | 检测扫线程名而非端口 |
| frida 线程名 | `pthread_setname_np` 改成引擎线程名 | 改 `task/*/comm` 读取路径 | 线程名本就干净 | 检测比对线程栈或 `gum` 符号 |
| `ptrace(TRACEME)` | hook `ptrace` 返回 -1/`EPERM` | 改 `ptrace` 判定路径 | 不用 ptrace（gadget 注入） | 检测用 `PTRACE_ATTACH` 试探 |
| `getprop` 系列 | hook `__system_property_get` 按 name 返伪造值 | 改属性区映射文件（`/dev/__properties__/properties_*`，按 SELinux 上下文分片） | 不改，断点处改返回值 | 检测直读 `/dev/__properties__` |
| `access("/data/adb/…")` | hook `access`/`faccessat` 返回 -1/`ENOENT` | 改 `do_faccessat` 判定（内核 `fs/open.c`，无 `vfs_faccessat` 这个符号） | 断在返回处改 `x0` | 检测走 `syscall` 直调（见 §7.2） |
| `stat` 时间戳 | hook `stat`/`statx` 改 `st_mtime` | 改 `vfs_statx` 结果 | 断在比较前改寄存器 | 检测读 `st_ino` 或比 `statfs` |

三条通用规律：**用户态每加一层过滤就多一处可被检出**（[ref 07](../ref/芊羽Android知识库/专题/Root检测与对抗/04-Hook系统/07-Hook检测与反制矩阵.md) 把这个规律写成了表），顺序是先试无痕（不改字节）、不行再内核、最后才用户态 hook；**`syscall` 直调是用户态方案的统一失效点**，§2.4 一旦命中就直接跳内核或无痕方案；**内核态方案自身要过隐藏**，改 `seq_file` 会动到模块可见性，见 [core/05](../core/05-内核模块与硬件断点.md) §6 与 [ref 11-09 隐藏内核模块](../ref/芊羽Android知识库/专题/Root检测与对抗/11-隐藏Root/09-隐藏内核模块.md)。

<!-- fix: 表里两个符号名是臆造的：`vfs_faccessat` 在内核里不存在（access 路径是 `do_faccessat`，见 fs/open.c；`vfs_statx` 才是真实符号），`__system_properties` 也不是符号名（属性区是 `/dev/__properties__/` 下的映射文件，见 ref 01-03 §属性区文件）。另 `proc_pid_maps` 同样无法确证（6.x 里是 `proc_pid_maps_op` + `show_map`），改为带确认方法的写法。 -->

> **待实测**：① `seq_file` 改法在目标 KMI 上是否可用——模块只做 `register_kprobe` 挂 `proc_pid_status` 并打印一次，`dmesg` 看是否触发；不触发说明该内核路径不同（或 kprobe 黑名单），改走 `vfs_read` 层或直接改内存。② 硬件断点槽位数——用 [templates/03-hwbp](../templates/03-hwbp/hwbp.c) 逐个设执行断点直到 `ptrace` 报错，记录可用槽位（ARM64 有限，被调试器占用后更少）。两项都记 KMI 分支与返回值。

## 6. 服务端侧检测为什么绕不过

客户端能改的只有"证据 → 上报"这一段，服务端拿到的是**结论**不是过程：

| 服务端手段 | 客户端可改的部分 | 绕不过的原因 |
|---|---|---|
| 完整性哈希上报 | 上报的哈希值本身 | 服务端有自己的基线库；改哈希等于自报"文件与官方不符" |
| 行为画像 | 单次操作的时间戳 | 分布是统计量，改单点不改变整体形状 |
| 证书/指纹聚类、版本一致性 | 设备标识字段、`ac_version` | 跨账号关联与版本表比对，单机伪造会与历史记录冲突 |

边界很清楚：**本地判据（本机读到的证据）都能伪造，远程判据（服务端掌握的独立副本）不能**。可行空间只有两条——让本地行为分布真的像人（[core/08](../core/08-自瞄-陀螺仪Hook与弹道.md) §6），以及保证上报字段与历史记录自洽。任何"hook 掉上报函数"只会让服务端看到"该字段缺失"，本身就是信号。详见 [ref 08-06](../ref/芊羽Android知识库/专题/Root检测与对抗/08-强校验与篡改/06-服务端风控与设备聚类.md)。

## 7. 代码
### 7.1 字符串交叉引用扫描器
给一个 `.rodata` 字符串的虚拟地址（`rizin` 的 `izz` 或 `strings -t x` 换算），扫出 `.text` 里所有 `ADRP+ADD` 引用它的位置：

```c
/* adrp_xref.c — 找引用某字符串地址的 ARM64 指令
 * aarch64-linux-android29-clang -O2 -o adrp_xref adrp_xref.c
 * 本环境用 NDK r30（30.0.16248370）验证：-Wall -Wextra 零警告；主机 gcc 未在本环境验证 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <elf.h>
int main(int argc, char **argv) {
    if (argc < 3) return 2;
    FILE *f = fopen(argv[1], "rb"); if (!f) return 1;
    fseek(f, 0, SEEK_END); long n = ftell(f); rewind(f);
    if (n <= (long)sizeof(Elf64_Ehdr)) { fclose(f); return 1; }   /* ftell 失败返回 -1，不挡住会 malloc 巨块 */
    uint8_t *b = malloc((size_t)n); if (!b || fread(b, 1, (size_t)n, f) != (size_t)n) return 1;
    fclose(f); Elf64_Ehdr *eh = (Elf64_Ehdr *)b;
    if (eh->e_ident[EI_CLASS] != ELFCLASS64 || eh->e_machine != EM_AARCH64) return 1;
    Elf64_Shdr *sh = (Elf64_Shdr *)(b + eh->e_shoff), *tx = NULL;
    const char *ss = (const char *)(b + sh[eh->e_shstrndx].sh_offset);
    for (int i = 0; i < eh->e_shnum; i++) if (!strcmp(ss + sh[i].sh_name, ".text")) tx = &sh[i];
    if (!tx) return 1;
    uint64_t va = strtoull(argv[2], NULL, 0), page = va & ~0xFFFULL;
    unsigned lo = (unsigned)(va & 0xFFF), hits = 0;
    for (size_t t = 0; t + 16 <= tx->sh_size; t += 4) {
        uint32_t in = *(uint32_t *)(b + tx->sh_offset + t);
        if ((in & 0x9F000000u) != 0x90000000u) continue;          /* ADRP */
        int64_t immlo = (in >> 29) & 3, immhi = (in >> 5) & 0x7FFFF;
        int64_t imm = (((immhi << 2) | immlo) << 12);             /* 33 位有符号 */
        if (imm & (1LL << 32)) imm -= (1LL << 33);
        uint64_t pc = tx->sh_addr + t;
        if ((uint64_t)((int64_t)(pc & ~0xFFFULL) + imm) != page) continue;
        unsigned rd = in & 0x1Fu;                                 /* ADRP 的 Rd */
        for (int k = 1; k <= 3; k++) {                            /* 后 3 条内找 ADD #lo12 */
            uint32_t nx = *(uint32_t *)(b + tx->sh_offset + t + 4 * k);
            if ((nx & 0x7F800000u) != 0x11000000u || (nx & 0x00400000u)) continue;
            if (((nx >> 10) & 0xFFF) != lo) continue;
            if (((nx >> 5) & 0x1Fu) != rd) continue;              /* ADD 的 Rn 必须就是 ADRP 的 Rd，否则是另一条基址 */
            printf("xref %#llx\n", (unsigned long long)(pc + 4 * k)); hits++; break;
        }
    }
    printf("%u xref(s)\n", hits); free(b); return 0;
}
```

只覆盖 `ADRP+ADD`。字符串地址若走 `ADRP+LDR`（从 GOT 取）或 `adr`（±1MB 内），要补 `LDR (unsigned offset)` 与 `ADR` 两种解码；**漏检不代表没有**。本机实测（NDK r30 / `aarch64-linux-android29-clang -O2 -shared`）两种情形都复现了：`.text` 在 `0x45d0`、`.rodata` 的字符串在 `0x4a8`（相距约 16KB）时，clang 直接生成 `adr x1, 0x4a8`，扫描器返回 0 个 xref；把 `.rodata` 撑到 3MB、字符串被推到 ±1MB 之外，才回到 `adrp`+`add x1, x1, #0x4a8`，扫描器命中且与 `llvm-objdump` 一致。**适用范围**：判定依据是"目标地址是否落在 ±1MB 可达范围内 + 符号是否本地（非 preemptible）"，不是某个固定距离阈值；只要 so 的 `.text` 与 `.rodata` 挨得近（常见于小 so、`-fPIC` 且符号 hidden），ADR 就可能是主路径。命中 0 时改用 `rizin` 的 `axt` 或手工看 `adr` 立即数，不要把 0 当结论。

<!-- fix: 原实现只比 imm12 与页基址，没校验 ADD 的 Rn 是否等于 ADRP 的 Rd——同一页内任意 ADRP+ADD 组合都会被报成 xref（误报）；补 Rd/Rn 匹配，并用 libt3.so 复验命中点仍为 0x304654。原文"相距 64KB 时生成 ADR"这个阈值也没有依据：真正的条件是 ±1MB 可达 + 符号本地，本机实测 16KB 走 ADR、3MB 走 ADRP+ADD，故改成实测数字。 -->

> **待实测**：目标 so 里 ADR 与 ADRP+ADD 的实际占比。方法：对同一个字符串地址，分别用 `rizin -2qc 'aaa; axt @ <va>'` 与本文扫描器各跑一次，差异条数即 ADR/LDR 路径漏检量。（记录 so 哈希/两者条数/差异原因）

### 7.2 hook `access()` 做路径白名单
```c
/* access_wl.c — 目标进程内对指定前缀的 access/faccessat 一律返回 ENOENT
 * aarch64-linux-android29-clang -shared -fPIC -O2 -o libaccess_wl.so access_wl.c -ldl
 * 本环境用 NDK r30 验证：-Wall -Wextra 零警告、可链接为 .so；主机 gcc 未验证 */
#define _GNU_SOURCE
#include <stdio.h>
#include <string.h>
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>
#include <link.h>
#include <dlfcn.h>
#include <sys/mman.h>
static const char *WL[] = { "/data/adb/", "/data/local/tmp/", "/sbin/", NULL };
static int (*o_acc)(const char *, int), (*o_facc)(int, const char *, int, int);
static int denied(const char *p) {
    if (!p) return 0;
    for (int i = 0; WL[i]; i++) if (!strncmp(p, WL[i], strlen(WL[i]))) return 1;
    return 0;
}
static int my_access(const char *p, int m) {
    if (denied(p)) { errno = ENOENT; return -1; }
    return o_acc(p, m);
}
static int my_faccessat(int fd, const char *p, int m, int fl) {
    if (fd == AT_FDCWD && denied(p)) { errno = ENOENT; return -1; }
    return o_facc(fd, p, m, fl);
}
/* 读 /proc/self/maps 拿该页的原始权限：.got.plt 一般是 rw-，开了 full RELRO 时该页可能已是 r--，
 * 一律恢复成 PROT_READ 会让后续延迟绑定写 .got.plt 时 SIGSEGV */
static int page_prot(uintptr_t pg) {
    FILE *f = fopen("/proc/self/maps", "r");
    if (!f) return PROT_READ | PROT_WRITE;
    char line[512]; int prot = PROT_READ | PROT_WRITE;
    while (fgets(line, sizeof line, f)) {
        unsigned long lo = 0, hi = 0; char perms[8] = {0};
        if (sscanf(line, "%lx-%lx %7s", &lo, &hi, perms) != 3) continue;
        if (pg < lo || pg >= hi) continue;
        prot = 0;
        if (perms[0] == 'r') prot |= PROT_READ;
        if (perms[1] == 'w') prot |= PROT_WRITE;
        if (perms[2] == 'x') prot |= PROT_EXEC;
        break;
    }
    fclose(f);
    return prot;
}
struct ctx { const char *sym; void *rep; void **orig; int hits; };
static int cb(struct dl_phdr_info *in, size_t sz, void *data) {
    (void)sz; struct ctx *c = data; uintptr_t base = in->dlpi_addr;
    const ElfW(Sym) *sym = NULL; const char *str = NULL;
    const ElfW(Rela) *jmprel = NULL; size_t plsz = 0;
    for (int i = 0; i < in->dlpi_phnum; i++) {
        const ElfW(Phdr) *ph = &in->dlpi_phdr[i];
        if (ph->p_type != PT_DYNAMIC) continue;
        /* bionic 已把 d_ptr 重定位成绝对地址；换 loader 时改成 base + d_ptr */
        for (const ElfW(Dyn) *d = (const ElfW(Dyn) *)(base + ph->p_vaddr); d->d_tag; d++) {
            if (d->d_tag == DT_SYMTAB) sym = (const ElfW(Sym) *)d->d_un.d_ptr;
            else if (d->d_tag == DT_STRTAB) str = (const char *)d->d_un.d_ptr;
            else if (d->d_tag == DT_JMPREL) jmprel = (const ElfW(Rela) *)d->d_un.d_ptr;
            else if (d->d_tag == DT_PLTRELSZ) plsz = d->d_un.d_val;
        }
    }
    if (!sym || !str || !jmprel || !plsz) return 0;
    for (size_t i = 0; i < plsz / sizeof(ElfW(Rela)); i++) {
        const ElfW(Rela) *r = &jmprel[i];
        if (strcmp(str + sym[ELF64_R_SYM(r->r_info)].st_name, c->sym)) continue;
        uintptr_t *slot = (uintptr_t *)(base + r->r_offset);
        if (*slot == (uintptr_t)c->rep) continue;      /* 已装过 */
        if (!*c->orig) *c->orig = (void *)*slot;       /* 先留原地址 */
        uintptr_t pg = (uintptr_t)slot & ~(uintptr_t)(getpagesize() - 1);
        int prot = page_prot(pg);                      /* 先记原权限，见下 */
        if (mprotect((void *)pg, getpagesize(), prot | PROT_WRITE)) continue;
        *slot = (uintptr_t)c->rep;
        mprotect((void *)pg, getpagesize(), prot);     /* 恢复原权限，不能一律设成 PROT_READ */
        c->hits++;
    }
    return 0;
}
__attribute__((constructor)) static void install(void) {
    struct ctx a = { "access", (void *)my_access, (void **)&o_acc, 0 };
    struct ctx f = { "faccessat", (void *)my_faccessat, (void **)&o_facc, 0 };
    /* 两个符号各自独立：任何一个取不到只跳过它自己，不能连带放弃另一个 */
    o_acc = (int (*)(const char *, int))dlsym(RTLD_DEFAULT, "access");
    if (o_acc) dl_iterate_phdr(cb, &a);
    o_facc = (int (*)(int, const char *, int, int))dlsym(RTLD_DEFAULT, "faccessat");
    if (o_facc) dl_iterate_phdr(cb, &f);
    fprintf(stderr, "[wl] access=%d faccessat=%d\n", a.hits, f.hits);
}
```
三条限制：**只对走 PLT 的调用生效**（同 so 内部 `bl` 到自己的封装、或 `syscall(SYS_faccessat)` 直调都拦不住 → 回 §2.4）；`dlsym(RTLD_DEFAULT, …)` 本身可能已被反作弊 hook，拿到假原函数 → 原指针应从 `link_map` 的 `l_info` 或按 `/proc/self/maps` 算偏移取；改 GOT 会留下"GOT 与 `dlsym` 不一致"的痕迹（[ref 07](../ref/芊羽Android知识库/专题/Root检测与对抗/04-Hook系统/07-Hook检测与反制矩阵.md) 的 GOT 比对一行），要无痕就换硬件断点（[core/05](../core/05-内核模块与硬件断点.md) §5）。覆盖率另需实测：装上后在 `my_access` 里打计数，与 §2.3 导入表里 `access`/`faccessat` 的实际引用次数对比；计数明显偏少说明存在直调或内部封装，需补 hook 点（记录命中数与差异原因）。

<!-- fix: 原代码 `mprotect(pg, ..., PROT_READ)` 把改过的 GOT 页一律恢复成只读——`.got.plt` 原本是 rw-，恢复成 r-- 后下一次延迟绑定写该页直接 SIGSEGV（只有 full RELRO 的 `.got` 才该是 r--）；改为先读 /proc/self/maps 记原权限再原样恢复。另 `if (!o_acc || !o_facc) return;` 会让任一符号取不到就两个都不装，改为各自独立。 -->

## 8. 方法论纪律
猜检测点是这篇唯一的失败模式，它长这样："`lib<ac>.so` 里有 `frida` 字符串，所以它检测 Frida"——字符串只证明**存在相关代码**，不证明**这条路径被调用**，更不证明**结果影响行为**。必须走的五步：

```text
1 提假设：写成可反驳的句子（"函数 F 读 /proc/self/maps 并把结果写入全局 G"）
2 找反例：先证明 F 不被调用（断点零命中）→ 假设死，换下一个候选
3 单变量：只改一处（返回值 / 一个字节 / 一个断点），其他全不动
4 双向复现：改→行为变；还原→行为回。只成立单向的是巧合
5 登记：so 哈希 + 偏移 + 设备 + ac 版本 + 日期，缺一项则下次不可复现
```
配套禁止清单：把 xref 命中写成"该 so 检测 X"（只证明代码存在）；把"改了就好了"当因果（可能是时序、网络、缓存差异）；复用不同版本 so 的偏移（版本一变偏移全废，必须按 `sha256sum` 绑定）；在未脱壳的 so 上读逻辑（读到的是壳的 stub）；只测一台设备就下结论（单机偶发与真检测无法区分）。每个确认点按六项登记：`so` 名 + `sha256sum`、模块基址 + 偏移（待实测）、§3 表中的检测族、证据（断点日志 / 改前改后）、§5 表中的绕法、该行对应的失效条件。

## 验收

- 每个"确认"的检测点都有：断点命中日志、返回值改前/改后的行为差异、还原后复现记录；
- `so` 哈希、偏移、设备型号、`ac_version`、核对日期五项齐全，换机可复现；关闭全部 hook 后目标行为回到基线（证明是因果，不是环境差异），连续 2 局无异常退出、无 `SIGSEGV`/`SIGILL`；用户态 hook 项在 `maps`/GOT 侧自检通过（[core/04](../core/04-反检测与隐蔽工程.md) §6）。

## 关联

- 载体识别前置 → [core/01 侦察](../core/01-侦察-进程与内存地图.md)、[ref 05-01 注入面全景](../ref/芊羽Android知识库/专题/Root检测与对抗/05-注入与进程/01-注入面全景与时机.md)；Hook 与注入实现 → [core/03](../core/03-Hook与注入全链路.md)、[ref 04-03 Inline 与 PLT-GOT](../ref/芊羽Android知识库/专题/Root检测与对抗/04-Hook系统/03-Native层Inline与PLT-GOT.md)
- 检测与反制总矩阵 → [ref 04-07 Hook 检测与反制矩阵](../ref/芊羽Android知识库/专题/Root检测与对抗/04-Hook系统/07-Hook检测与反制矩阵.md)；强校验与服务端 → [ref 08 强校验与篡改](../ref/芊羽Android知识库/专题/Root检测与对抗/08-强校验与篡改/README.md)、[core/10 协议逆向](../core/10-协议逆向与服务端权威.md)
- 隐蔽与一致性 → [core/04](../core/04-反检测与隐蔽工程.md)、[ref 11 隐藏 Root](../ref/芊羽Android知识库/专题/Root检测与对抗/11-隐藏Root/README.md)；内核态与硬件断点 → [core/05](../core/05-内核模块与硬件断点.md)、[templates/03-hwbp](../templates/03-hwbp/hwbp.c)
- 同目录专项（检测点定位后的功能实现） → [子弹追踪](子弹追踪.md)、[瞄准系统-判定圈与平滑](瞄准系统-判定圈与平滑.md)
