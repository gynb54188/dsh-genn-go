/* ptrace 注入器骨架：attach → 远程 mmap → 写路径 → 调 dlopen → detach
 * 编译：aarch64-linux-android29-clang -static -O2 -o inject inject.c
 * 用法：./inject <pid> /data/local/tmp/libcheat.so
 * 依赖：root；目标进程可 attach
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <sys/ptrace.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <sys/mman.h>
#include <asm/ptrace.h>
#include <linux/elf.h>
#include <elf.h>
#include <fcntl.h>
#include <dlfcn.h>          // fix: RTLD_NOW 定义在此；原文件漏了它，编译直接报 undeclared identifier

#define LOG(fmt, ...) fprintf(stderr, "[inject] " fmt "\n", ##__VA_ARGS__)

static int get_regs(pid_t pid, struct user_pt_regs *r) {
    struct iovec io = { r, sizeof(*r) };
    return ptrace(PTRACE_GETREGSET, pid, (void *)NT_PRSTATUS, &io);
}
static int set_regs(pid_t pid, struct user_pt_regs *r) {
    struct iovec io = { r, sizeof(*r) };
    return ptrace(PTRACE_SETREGSET, pid, (void *)NT_PRSTATUS, &io);
}

/* 在目标进程内找一条 "svc #0; ret" 作为 syscall 跳板 */
static unsigned long find_svc_gadget(pid_t pid, unsigned long base, size_t size) {
    unsigned char buf[4096];
    for (size_t off = 0; off + 8 <= size; off += sizeof(buf)) {
        size_t n = (size - off < sizeof(buf)) ? size - off : sizeof(buf);
        struct iovec l = { buf, n }, r = { (void *)(base + off), n };
        if (process_vm_readv(pid, &l, 1, &r, 1, 0) != (ssize_t)n) continue;
        for (size_t i = 0; i + 8 <= n; i += 4) {
            /* svc #0 = 0xD4000001, ret = 0xD65F03C0 */
            if (*(unsigned int *)(buf + i) == 0xD4000001u &&
                *(unsigned int *)(buf + i + 4) == 0xD65F03C0u)
                return base + off + i;
        }
    }
    return 0;
}

static unsigned long find_module_base(pid_t pid, const char *name) {
    char path[64], line[512];
    snprintf(path, sizeof(path), "/proc/%d/maps", pid);
    FILE *f = fopen(path, "r");
    if (!f) return 0;
    unsigned long base = 0;
    while (fgets(line, sizeof(line), f)) {
        if (!strstr(line, name)) continue;
        unsigned long s = 0, off = 0;
        if (sscanf(line, "%lx-%*lx %*s %lx", &s, &off) != 2) continue;
        /* fix: 首行 offset 不一定是 0（APK 内 so、page-aligned 段），基址应为 start - offset */
        base = s - off;
        break;
    }
    fclose(f);
    return base;
}

static unsigned long remote_syscall(pid_t pid, struct user_pt_regs *saved,
                                    unsigned long gadget, long n,
                                    unsigned long a0, unsigned long a1,
                                    unsigned long a2, unsigned long a3,
                                    unsigned long a4, unsigned long a5) {
    struct user_pt_regs r = *saved;
    r.regs[8] = n; r.regs[0] = a0; r.regs[1] = a1; r.regs[2] = a2;
    r.regs[3] = a3; r.regs[4] = a4; r.regs[5] = a5;
    r.pc = gadget;
    if (set_regs(pid, &r) < 0) return (unsigned long)-1;
    if (ptrace(PTRACE_CONT, pid, 0, 0) < 0) return (unsigned long)-1;
    int st; waitpid(pid, &st, 0);
    if (get_regs(pid, &r) < 0) return (unsigned long)-1;
    return r.regs[0];
}

int main(int argc, char **argv) {
    if (argc < 3) { LOG("usage: %s <pid> <so_path>", argv[0]); return 1; }
    pid_t pid = (pid_t)atoi(argv[1]);
    const char *so = argv[2];

    if (ptrace(PTRACE_ATTACH, pid, 0, 0) < 0) { LOG("attach: %s", strerror(errno)); return 1; }
    int st; waitpid(pid, &st, 0);

    struct user_pt_regs saved;
    int have_saved = 0;                 // fix: 原 detach 路径无条件 set_regs(&saved)，getregs 失败时写回的是未初始化栈数据
    if (get_regs(pid, &saved) < 0) { LOG("getregs: %s", strerror(errno)); goto detach; }
    have_saved = 1;

    unsigned long libc = find_module_base(pid, "libc.so");
    unsigned long libdl = find_module_base(pid, "libdl.so");
    if (!libc || !libdl) { LOG("module base not found"); goto detach; }

    /* ================= 未实现：ELF 动态符号解析 =================
     * 下面这一段是 TODO 占位，不是可用实现。dlopen_addr 恒为 0，
     * 程序会打印 "dlopen addr unresolved" 并在 detach 后返回，注入不会发生。
     *
     * 需要自己实现 elf_lookup(base, "dlopen")：
     *   1) 从 base 读 ElfW(Ehdr)，用 e_phoff/e_phnum 找 PT_DYNAMIC；
     *   2) 遍历 ElfW(Dyn)，取 DT_STRTAB / DT_SYMTAB / DT_HASH 或 DT_GNU_HASH / DT_STRSZ；
     *   3) 先看 .dynsym 是否已解析（Android 上 libc/libdl 的 GOT 已填好，可直接读
     *      DT_JMPREL + DT_PLTRELSZ 里对应的 R_AARCH64_JUMP_SLOT 目标地址，比查符号表省事）；
     *   4) 或退一步用 DT_GNU_HASH 遍历，按 strtab+st_name 比较名字。
     * 真实调用链：dlopen 在 API 24+ 的 libdl.so 里是 libc 的转调，优先从 libc.so 找。
     * ========================================================== */
    unsigned long dlopen_addr = 0; /* TODO: 未实现——替换为 elf_lookup(libc, "dlopen") */
    if (!dlopen_addr) { LOG("dlopen addr unresolved (TODO 未实现，注入流程到此终止)"); goto detach; }

    unsigned long gadget = find_svc_gadget(pid, libc, 0x20000);
    if (!gadget) { LOG("svc gadget not found"); goto detach; }

    unsigned long mem = remote_syscall(pid, &saved, gadget, 222 /*mmap*/,
                                       0, 0x2000, PROT_READ | PROT_WRITE | PROT_EXEC,
                                       MAP_PRIVATE | MAP_ANONYMOUS, (unsigned long)-1, 0);
    if (mem == (unsigned long)-1) { LOG("remote mmap failed"); goto detach; }
    LOG("remote mem @ %lx", mem);

    /* 写 so 路径到 mem+0x100 */
    char *local = malloc(0x2000);
    memset(local, 0, 0x2000);
    strncpy(local + 0x100, so, 0x1000 - 1);
    struct iovec l = { local, 0x2000 }, r = { (void *)mem, 0x2000 };
    if (process_vm_writev(pid, &l, 1, &r, 1, 0) != 0x2000) { LOG("writev failed"); free(local); goto detach; }
    free(local);

    /* 调 dlopen(path, RTLD_NOW) */
    struct user_pt_regs call = saved;
    call.regs[0] = mem + 0x100;
    call.regs[1] = RTLD_NOW;
    call.regs[2] = 0;
    call.pc = dlopen_addr;
    call.sp = (mem + 0x1F00) & ~0xFUL;   /* 16 字节对齐 */
    set_regs(pid, &call);
    ptrace(PTRACE_CONT, pid, 0, 0);
    waitpid(pid, &st, 0);

    struct user_pt_regs after;
    if (get_regs(pid, &after) == 0)
        LOG("dlopen returned %llx (status %d)", (unsigned long long)after.regs[0],
            WIFSTOPPED(st) ? WSTOPSIG(st) : -1);   // fix: regs[0] 是 __u64，%lx 在 aarch64 上是格式不匹配告警

detach:
    if (have_saved) set_regs(pid, &saved);
    ptrace(PTRACE_DETACH, pid, 0, 0);
    return 0;
}
