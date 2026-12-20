# so 注入专项：ARM64 完整实现

> **适用版本**：Android 8.0–16；ARM64；NDK r26+　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：root（`CAP_SYS_PTRACE` 或同 uid + ptrace 关系）；目标 abi 为 `arm64-v8a`

## 原理

注入要做四件事，缺一不可：

```text
① 停住目标（并保证只有你停的）
② 让目标"替你说一句话"——远程执行一次 dlopen
③ 拿到 so 句柄，so 的 constructor / JNI_OnLoad 开始跑
④ 擦干净（恢复寄存器、detach、不留 fd）
```

大多数失败都发生在②：`dlopen` 的地址算错、参数放错寄存器、栈没对齐、caller_addr 非法。这篇把每一步拆到可编译。

## 1. 解析目标 so 的符号（最关键的一块）

不要指望在自己的进程里 `dlsym` 目标进程的函数——地址空间不同。正确做法：**读磁盘上的 so 文件，解析 `.dynsym`，得到符号的"段内偏移"，再加上目标进程里的模块基址**。

```c
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <elf.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

/* fix: d_ptr 是虚拟地址；read 到平面缓冲后必须按 PT_LOAD 换算成文件内偏移 */
static uint64_t vaddr_to_off(const Elf64_Phdr *ph, int phnum, uint64_t vaddr) {
    for (int i = 0; i < phnum; i++) {
        if (ph[i].p_type != PT_LOAD) continue;
        if (vaddr >= ph[i].p_vaddr && vaddr < ph[i].p_vaddr + ph[i].p_filesz)
            return ph[i].p_offset + (vaddr - ph[i].p_vaddr);
    }
    return UINT64_MAX;
}

/* fix: Android 的 .so 默认只有 DT_GNU_HASH（NDK API 21/29/34/36 的 libdl/libc/libm/libz/libandroid 实测 6/6 无 DT_HASH），
   用 GNU hash 的桶与链反推符号数：取桶内最大下标，再沿链走到链尾（bit0=1 为链尾） */
static uint64_t nsym_from_gnu_hash(const uint32_t *h) {
    uint32_t nbuckets = h[0], symoffset = h[1], bloom_size = h[2];
    const uint32_t *buckets = h + 4 + bloom_size * 2;   /* Elf64 的 bloom 项是 8 字节 */
    const uint32_t *chain = buckets + nbuckets;
    uint64_t last = 0;
    for (uint32_t i = 0; i < nbuckets; i++)
        if (buckets[i] > last) last = buckets[i];
    if (last < symoffset) return symoffset;
    while (!(chain[last - symoffset] & 1u)) last++;
    return last + 1;
}

/* 从本地 so 文件读符号的 st_value（虚拟地址，需加 load_bias） */
uint64_t elf_symbol_value(const char *path, const char *want, int *found) {
    *found = 0;
    int fd = open(path, O_RDONLY);
    if (fd < 0) return 0;

    struct stat st;
    if (fstat(fd, &st) < 0 || st.st_size < (off_t)sizeof(Elf64_Ehdr)) { close(fd); return 0; }
    size_t sz = (size_t)st.st_size;
    void *map = malloc(sz);
    if (!map) { close(fd); return 0; }
    /* fix: 单次 read 可能短读（大文件、被信号打断），循环读满；读不满就放弃 */
    size_t got = 0;
    while (got < sz) {
        ssize_t n = read(fd, (char *)map + got, sz - got);
        if (n <= 0) break;
        got += (size_t)n;
    }
    close(fd);
    if (got != sz) { free(map); return 0; }

    const Elf64_Ehdr *eh = (const Elf64_Ehdr *)map;
    if (memcmp(eh->e_ident, ELFMAG, SELFMAG) || eh->e_machine != EM_AARCH64) { free(map); return 0; }

    /* 遍历 PT_DYNAMIC 拿符号表/字符串表/哈希表 */
    const Elf64_Phdr *ph = (const Elf64_Phdr *)((const char *)map + eh->e_phoff);
    const Elf64_Dyn *dyn = NULL;
    for (int i = 0; i < eh->e_phnum; i++) {
        if (ph[i].p_type == PT_DYNAMIC) {
            dyn = (const Elf64_Dyn *)((const char *)map + ph[i].p_offset);
            break;
        }
    }
    if (!dyn) { free(map); return 0; }

    uint64_t symtab = UINT64_MAX, strtab = UINT64_MAX, strsz = 0, nsym = 0;
    uint64_t syment = sizeof(Elf64_Sym);
    for (const Elf64_Dyn *d = dyn; d->d_tag != DT_NULL; d++) {
        switch (d->d_tag) {
            case DT_SYMTAB: symtab = vaddr_to_off(ph, eh->e_phnum, d->d_un.d_ptr); break;
            case DT_STRTAB: strtab = vaddr_to_off(ph, eh->e_phnum, d->d_un.d_ptr); break;
            case DT_STRSZ:  strsz  = d->d_un.d_val; break;
            case DT_SYMENT: syment = d->d_un.d_val; break;
            default: break;
        }
    }
    if (symtab == UINT64_MAX || strtab == UINT64_MAX || strsz == 0 || syment == 0) { free(map); return 0; }

    /* 符号数量：DT_HASH 的 nchain 最准；只有 DT_GNU_HASH 时按桶链反推；都没有才估算 */
    for (const Elf64_Dyn *d = dyn; d->d_tag != DT_NULL; d++) {
        if (d->d_tag == DT_HASH && nsym == 0) {
            uint64_t off = vaddr_to_off(ph, eh->e_phnum, d->d_un.d_ptr);
            if (off != UINT64_MAX) nsym = ((const uint32_t *)((const char *)map + off))[1];  /* h[0]=nbucket, h[1]=nchain */
        } else if (d->d_tag == DT_GNU_HASH && nsym == 0) {
            uint64_t off = vaddr_to_off(ph, eh->e_phnum, d->d_un.d_ptr);
            if (off != UINT64_MAX) nsym = nsym_from_gnu_hash((const uint32_t *)((const char *)map + off));
        }
    }
    if (nsym == 0 && strtab > symtab) nsym = (strtab - symtab) / syment;   /* 兜底，实测会偏大 30%~35% */

    const char *str = (const char *)map + strtab;
    uint64_t out = 0;
    for (uint64_t i = 0; i < nsym; i++) {
        const Elf64_Sym *s = (const Elf64_Sym *)((const char *)map + symtab + i * syment);
        /* fix: nsym 是估算值时（无 DT_HASH 又无 DT_GNU_HASH），必须用 DT_STRSZ 挡住 st_name 越界，
           否则 strtab + st_name 会读到缓冲区外（libc.so 实测多扫 484 条，其中 411 条 st_name 越界） */
        if (s->st_name == 0 || s->st_name >= strsz || s->st_shndx == SHN_UNDEF) continue;
        if (strcmp(str + s->st_name, want) == 0) { out = s->st_value; *found = 1; break; }
    }

    free(map);
    return out;
}
```

<!-- fix: 已用真机 NDK 的 aarch64 .so 实测：libdl.so(API29) dlopen→0x1028、libc.so mmap→0x191f8 / malloc→0x190a8，与 readelf 一致；自编译 libtest.so 的 exported_add→0x4658、static 符号 hidden_mul 正确找不到 -->

| 点 | 说明 |
|---|---|
| `d_un.d_ptr` | 对 `DT_SYMTAB`/`DT_STRTAB` 是**虚拟地址**，不是文件偏移；`mmap` 成 `p_vaddr` 布局时可直接加，`read` 到平面缓冲时必须走上面的 `vaddr_to_off()`（实测 NDK 的 so 恰好 `p_vaddr == p_offset`，所以"直接当偏移用"也能跑通，但这是文件布局的巧合，不是语义） |
| `SHN_UNDEF` | 未定义符号（导入），跳过；要找的是导出 |
| 版本化符号 | `readelf` 显示成 `name@@VER`，但 `.dynsym` 里 `st_name` **不含** `@@` 后缀，`strcmp` 比较裸名即可；版本信息在 `.gnu.version`（`DT_VERSYM`）里 |
| GNU hash | bionic 产出的 so 默认只有 `DT_GNU_HASH`，所以上面的 GNU hash 计数分支是主路径，`DT_HASH` 分支基本不会命中 |

> **待实测**：目标机上 `libdl.so` 是否仍导出 `dlopen`。方法：`readelf -sW /system/lib64/libdl.so | grep -i dlopen`。NDK sysroot 实测 API 21/29/34/36 的 `libdl.so` 导出表是 dlclose/dlsym/dlvsym/dl_iterate_phdr/dlerror/dlopen/android_dlopen_ext/dladdr 等 12 项，**没有** `__loader_dlopen`（它是 bionic 内部符号，设备上是否可见需在真机 sysroot 里再确认）

## 2. 找 syscall 跳板

远程执行 `mmap` 需要在目标进程里有一条 `svc #0`。两种来源：

```c
#include <stdint.h>     /* fix: 该块原来缺 stdint/sys/types，单独编译报 unknown type name 'uint64_t' */
#include <sys/types.h>
#include <string.h>     /* fix: 用 memcpy 代替未对齐的 *(uint32_t*) */

/* 方案 A：扫 libc 的 PT_LOAD 段找 "svc #0; ret" */
static ssize_t mem_read(pid_t pid, uint64_t addr, void *buf, size_t len);   /* 实现在 §3 */

static uint64_t find_svc_gadget(pid_t pid, uint64_t start, size_t size) {
    unsigned char buf[4096];
    /* fix: 每轮少推进 8 字节，否则跨块边界的 "svc;ret" 会被漏掉 */
    for (size_t off = 0; off + 8 <= size; off += sizeof(buf) - 8) {
        size_t n = (size - off < sizeof(buf)) ? size - off : sizeof(buf);
        if (mem_read(pid, start + off, buf, n) != (ssize_t)n) continue;
        for (size_t i = 0; i + 8 <= n; i += 4) {
            uint32_t a, b;
            /* fix: buf 是 unsigned char[]，直接 *(uint32_t*) 是未对齐访问（UB，UBSan 会报） */
            memcpy(&a, buf + i, 4);
            memcpy(&b, buf + i + 4, 4);
            if (a == 0xD4000001u && b == 0xD65F03C0u) return start + off + i;  /* svc #0 ; ret */
        }
    }
    return 0;
}
```

```c
#include <stdint.h>     /* fix: 缺 stdint，单独编译报 unknown type name 'uint64_t' */

/* 方案 B：直接用 libc 里 mmap 的实现地址——它本身就是 syscall 包装，末尾会 svc #0 后返回 */
/* fix: 原块在文件作用域用函数调用初始化全局变量，C 里不是常量表达式，编译直接失败；改成函数 */
static uint64_t mmap_wrapper_addr(uint64_t base_libc) {
    int ok = 0;
    uint64_t off = elf_symbol_value("/system/lib64/libc.so", "mmap", &ok);
    return ok ? base_libc + off : 0;
}
```

方案 B 更稳（不依赖字节特征），但要求该函数**不检查任何全局状态**；`mmap` 满足。

## 3. 完整注入流程

> 本节与 §1（`elf_symbol_value`）、§2（`find_svc_gadget`）拼在同一个 .c 里才是完整 TU；单独贴 §3 会报 `elf_symbol_value` / `find_svc_gadget` 未声明。

```c
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <dlfcn.h>          /* fix: RTLD_NOW 定义在 dlfcn.h，原块漏了，编译报 undeclared identifier */
#include <sys/ptrace.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <sys/mman.h>
#include <asm/ptrace.h>
#include <linux/elf.h>

#define SYS_MMAP 222        /* aarch64：NDK asm/unistd_64.h 实测 __NR_mmap = 222 */

/* ---- 外部依赖：下面三个函数原文档直接调用但没给实现，这里补最小可用版本 ---- */
static uint64_t module_base(pid_t pid, const char *name) {
    char path[64], line[512];
    snprintf(path, sizeof(path), "/proc/%d/maps", pid);
    FILE *f = fopen(path, "r");
    if (!f) return 0;
    uint64_t base = 0;
    while (fgets(line, sizeof(line), f)) {
        if (!strstr(line, name)) continue;
        unsigned long s = 0, off = 0;
        if (sscanf(line, "%lx-%*lx %*s %lx", &s, &off) != 2) continue;
        base = (uint64_t)s - (uint64_t)off;   /* 首行 offset 不一定是 0（APK 内 so），基址 = start - offset */
        break;
    }
    fclose(f);
    return base;
}
static ssize_t mem_read(pid_t pid, uint64_t addr, void *buf, size_t len) {
    struct iovec l = { buf, len }, r = { (void *)(uintptr_t)addr, len };
    return process_vm_readv(pid, &l, 1, &r, 1, 0);
}
static ssize_t mem_write(pid_t pid, uint64_t addr, const void *buf, size_t len) {
    struct iovec l = { (void *)buf, len }, r = { (void *)(uintptr_t)addr, len };
    return process_vm_writev(pid, &l, 1, &r, 1, 0);
}

static int read_regs(pid_t pid, struct user_pt_regs *r) {
    struct iovec io = { r, sizeof(*r) };
    return ptrace(PTRACE_GETREGSET, pid, (void *)(uintptr_t)NT_PRSTATUS, &io);
}
static int write_regs(pid_t pid, struct user_pt_regs *r) {
    struct iovec io = { r, sizeof(*r) };
    return ptrace(PTRACE_SETREGSET, pid, (void *)(uintptr_t)NT_PRSTATUS, &io);
}

int inject(pid_t pid, const char *so_path, const char *libc_path, const char *libdl_path) {
    int ok = 0, from_libc = 0;
    uint64_t dlopen_val = elf_symbol_value(libdl_path, "dlopen", &ok);
    if (!ok) { dlopen_val = elf_symbol_value(libc_path, "dlopen", &ok); from_libc = ok; }  /* fix: libc_path 原来传了没用，-Wextra 报 unused parameter */
    if (!ok) dlopen_val = elf_symbol_value(libdl_path, "__loader_dlopen", &ok);
    if (!ok) { fprintf(stderr, "no dlopen in %s / %s\n", libdl_path, libc_path); return -1; }

    if (ptrace(PTRACE_ATTACH, pid, 0, 0) < 0) { perror("attach"); return -1; }
    int st;
    waitpid(pid, &st, 0);

    struct user_pt_regs saved, r;
    int have_saved = 0;   /* fix: getregs 失败时 saved 是未初始化栈数据，不能拿去回写 */
    if (read_regs(pid, &saved) < 0) { perror("getregs"); goto out_detach; }
    have_saved = 1;

    uint64_t base_libc  = module_base(pid, "libc.so");
    uint64_t base_libdl = module_base(pid, "libdl.so");
    if (!base_libc || !base_libdl) { fprintf(stderr, "base not found\n"); goto out_restore; }

    uint64_t gadget = find_svc_gadget(pid, base_libc, 0x20000);
    if (!gadget) { fprintf(stderr, "no svc gadget\n"); goto out_restore; }

    /* ① 远程 mmap 0x8000（0x2000 太小：路径字符串在低地址，栈从高地址向下长，会撞上） */
    r = saved;
    r.regs[8] = SYS_MMAP;
    r.regs[0] = 0;
    r.regs[1] = 0x8000;
    r.regs[2] = PROT_READ | PROT_WRITE;
    r.regs[3] = MAP_PRIVATE | MAP_ANONYMOUS;
    r.regs[4] = (uint64_t)-1;
    r.regs[5] = 0;
    r.pc = gadget;
    r.regs[30] = 0;   /* fix: x30 就是 lr；user_pt_regs 没有 lr 成员（NDK asm/ptrace.h 实测只有 regs[31]+sp+pc+pstate）。
                         不置 x30 的话，svc 后的 ret 会跳回被中断函数的返回地址继续跑 → 目标必崩 */
    if (write_regs(pid, &r) < 0) goto out_restore;
    ptrace(PTRACE_CONT, pid, 0, 0); waitpid(pid, &st, 0);
    if (read_regs(pid, &r) < 0) goto out_restore;
    uint64_t remote = r.regs[0];
    if ((int64_t)remote < 0) { fprintf(stderr, "remote mmap failed %lld\n", (long long)remote); goto out_restore; }

    /* ② 写路径字符串 + 预留栈 */
    char *page = calloc(1, 0x8000);
    if (!page) goto out_restore;
    strncpy(page + 0x100, so_path, 0xE00 - 1);   /* fix: 原 0xE00 可能不补 NUL，留 1 字节 */
    if (mem_write(pid, remote, page, 0x8000) != (ssize_t)0x8000) { free(page); goto out_restore; }
    free(page);

    /* ③ 调 dlopen(path, RTLD_NOW) */
    r = saved;
    r.regs[0] = remote + 0x100;            /* filename */
    r.regs[1] = RTLD_NOW;                  /* flags = 2 */
    r.regs[2] = 0;                         /* caller_addr：dlopen 只有两个参数，x2 是垃圾但不会被读 */
    r.pc = (from_libc ? base_libc : base_libdl) + dlopen_val;   /* 符号从哪个模块来就加哪个基址 */
    r.sp = (remote + 0x7F00) & ~(uint64_t)0xF;   /* 16 字节对齐，且离路径字符串 0x7E00 远 */
    r.regs[30] = 0;                        /* fix: 同上，让 ret 落在 0 地址上停住 */
    if (write_regs(pid, &r) < 0) goto out_restore;
    ptrace(PTRACE_CONT, pid, 0, 0);
    waitpid(pid, &st, 0);
    if (read_regs(pid, &r) == 0)
        fprintf(stderr, "dlopen -> %llx (stop sig %d)\n",
                (unsigned long long)r.regs[0],
                WIFSTOPPED(st) ? WSTOPSIG(st) : -1);

    write_regs(pid, &saved);               /* 先恢复寄存器，再 detach */
    ptrace(PTRACE_DETACH, pid, 0, 0);
    return 0;

out_restore:
    if (have_saved) write_regs(pid, &saved);
out_detach:
    ptrace(PTRACE_DETACH, pid, 0, 0);
    return -1;                             /* fix: 原来无条件 return 0，失败也报成功 */
}
```

<!-- fix: 关键改动 ①补 stdio/stdlib/string/dlfcn 头 ②module_base/mem_read/mem_write 原为未定义符号，已补实现 ③两次远程调用都把 lr 置 0：不置则 svc 后的 ret 会回到被中断函数的返回地址，栈已错位，目标必崩 ④saved 加 have_saved 保护 ⑤远程页从 0x2000 扩到 0x8000，sp 从 0x1F00 提到 0x7F00（原来栈向下长会压到 0x100 的路径字符串）⑥失败路径返回 -1 -->

> **待实测**：把 `lr` 置 0 会让目标线程收一次 SIGSEGV 才停下（`PTRACE_DETACH` 传信号 0，异常不会转交给应用）。若目标游戏自带 crash handler 会把它当真实崩溃上报，改用：`PTRACE_SEIZE` + `PTRACE_INTERRUPT`，并把 `lr` 指向 `gadget+4`（ret 自旋）而不是 0。验证方法：注入前后各采一次 `/proc/<pid>/stat` 的 `sigcatch`/logcat 里的 native crash 计数

| 失败点 | 现象 | 原因与处理 |
|---|---|---|
| `attach` EPERM | 权限/SELinux 域 | 换 root 域执行；或走 Zygisk（[launch/04](../launch/04-Zygisk模块.md)） |
| `remote mmap` 负数 | 目标内存紧张 / seccomp | 试 0x4000；或复用目标已有的可写段 |
| `dlopen` 返回 0 | 路径不可读、命名空间隔离、16KB 未对齐 | 换 `/data/adb/modules/...`；用 `android_dlopen_ext` 指定命名空间 |
| 注入后立刻崩 | 栈未对齐、单线程停、时序太早 | 对齐 sp；全停线程；等引擎初始化 |
| 注入成功但功能无效 | so 加载进错误的 linker namespace | 用带 `caller_addr` 的加载入口（`__loader_dlopen`，或改用 `android_dlopen_ext` + `android_dlopen_ext_args`），`caller_addr` 传一个**目标 so 内的合法地址** |

## 4. 命名空间与 `__loader_dlopen`

Android 8+ 的 linker 有命名空间隔离：从 `libdl.so` 调 `dlopen` 用的是调用者所在的 namespace。若你的 so 依赖目标游戏的 so（如 `libil2cpp.so`），必须在**同一命名空间**里加载。

```c
#include <dlfcn.h>

/* 在目标进程里执行（同样走 §3 的"改寄存器 + PTRACE_CONT"），不是在本进程里直接调 */
typedef void *(*loader_dlopen_t)(const char *filename, int flags, const void *caller_addr);

void *ns_dlopen(uint64_t base_libdl, uint64_t loader_dlopen_off,
                const char *path, uint64_t caller_addr) {
    if (!loader_dlopen_off) return NULL;    /* fix: 原块的 loader_dlopen_val 从未被赋值，等于跳到偏移 0 */
    loader_dlopen_t real = (loader_dlopen_t)(uintptr_t)(base_libdl + loader_dlopen_off);
    return real(path, RTLD_NOW, (const void *)(uintptr_t)caller_addr);
}
```

`caller_addr` 必须落在目标模块的可执行段内，否则 linker 可能判定为外部调用并拒绝或选错 namespace。典型取值是目标主 so 的基址 + 一个已知函数偏移。

> **待实测**：`__loader_dlopen` 在目标机上的真实来源。NDK sysroot 实测 API 21/29/34/36 的 `libdl.so` 导出表里没有 `__loader_dlopen`（只有 dlopen/dlclose/dlsym/dlvsym/dladdr/dlerror/dl_iterate_phdr/android_dlopen_ext 等 12 项）；它是 bionic 内部符号，可能在 `libc.so` 或根本不在公共 dynsym。方法：`readelf -sW /apex/com.android.runtime/lib64/bionic/libc.so | grep loader_dlopen`，有值就用它的 `st_value`，没有就改用 `android_dlopen_ext`（参数结构见 `dlfcn.h` 的 `android_dlopen_ext_args`）

## 5. memfd 变体（不落地）

```c
#include <sys/syscall.h>
#include <unistd.h>

/* 目标进程内：memfd_create + 写入 so 字节，返回 fd（之后 dlopen("/proc/self/fd/N")） */
static int memfd_stage(const void *data, size_t len) {
    int fd = (int)syscall(SYS_memfd_create, "cheat", 0);   /* aarch64 实测 __NR_memfd_create = 279 */
    if (fd < 0) return -1;
    const char *p = (const char *)data;
    size_t off = 0;
    while (off < len) {
        ssize_t w = write(fd, p + off, len - off);
        if (w <= 0) { close(fd); return -1; }
        off += (size_t)w;
    }
    return fd;
    /* 调用侧：snprintf(path, sizeof(path), "/proc/self/fd/%d", fd); dlopen(path, RTLD_NOW); */
}
```

| 优点 | 缺点 |
|---|---|
| 磁盘零落地，静态扫描抓不到 | `maps` 里仍显示 `/memfd:cheat` |
| 不受文件权限/SELinux 路径限制 | 部分 ROM 禁匿名 exec（`execmem` 策略） |

彻底隐身要接 [launch/11 内存加载器](../launch/11-内存加载器.md)。

## 6. 线程安全与时序

| 做法 | 后果 |
|---|---|
| 只 `PTRACE_ATTACH` 主线程 | 其他线程继续跑，改寄存器期间可能撞上同一函数 → 崩 |
| `PTRACE_SEIZE` + `PTRACE_INTERRUPT` 全停 | 安全，但停顿时间长（反作弊可测到） |
| 注入后立刻 `PTRACE_DETACH` | 必做，`TracerPid` 是最大暴露面 |
| 等 `libil2cpp.so` 加载后再注入 | 避免 `dlsym` 失败；用 `dlopen("libil2cpp.so", RTLD_NOLOAD)` 轮询 |

## 7. 收尾检查清单

```text
[ ] PTRACE_DETACH 后目标 /proc/<pid>/status 的 TracerPid == 0
[ ] 目标进程内没有残留的匿名 rwx 段（远程 mmap 段要 mprotect 降权或留着但不可执行）
[ ] 注入用的远程内存段已释放或标记为 RW
[ ] 目标未因注入崩溃（连续 20 次注入成功率 > 95%）
[ ] 注入后 so 的 constructor 已执行（打一行日志或写一个标志位验证）
```

## 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| `TracerPid` | `/proc/self/status` | 注入完立刻 detach |
| 新增 so | `maps` / `dl_iterate_phdr` | 内存加载 / 路径伪装 |
| 匿名 rwx | `maps` 权限扫描 | 用完降权 |
| `dlopen` 调用者 | hook `android_dlopen_ext` | 内存加载 |
| 注入造成的时间抖动 | 帧时间异常 | 缩短停顿、避开关键帧 |

## 关联

- Hook → [core/03](../core/03-Hook与注入全链路.md)
- 零落地 → [launch/11](../launch/11-内存加载器.md)
- Zygisk 替代 → [launch/04](../launch/04-Zygisk模块.md)
- 模板 → `templates/02-ptrace-inject/inject.c`
