/* 完整 ARM64 注入器（自包含，可直接编译运行）
 * 编译：aarch64-linux-android29-clang -static -O2 -o inject inject_full.c
 * 用法：./inject <pid> <so绝对路径> [libc路径] [libdl路径]
 * 依赖：root；目标 abi arm64-v8a
 *
 * 本文件把 deepdive/注入so-ARM64.md 的全部步骤落成可运行代码：
 *   1. 从本地 so 文件解析符号 st_value（不依赖目标进程 dlsym）
 *   2. 读 /proc/pid/maps 拿模块基址
 *   3. 扫 libc 的 PT_LOAD 找 "svc #0; ret" 跳板
 *   4. 远程 mmap 一页、写路径、调 dlopen、读返回值
 *   5. 恢复寄存器、detach
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <fcntl.h>
#include <dlfcn.h>
#include <sys/ptrace.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <asm/ptrace.h>
#include <linux/elf.h>
#include <elf.h>

#define SYS_MMAP 222
#define PAGE_SZ  0x2000

/* ---------------- 基础读写 ---------------- */
static ssize_t mem_read(pid_t pid, unsigned long addr, void *buf, size_t len) {
    struct iovec l = { buf, len }, r = { (void *)addr, len };
    return process_vm_readv(pid, &l, 1, &r, 1, 0);
}

static ssize_t mem_write(pid_t pid, unsigned long addr, const void *buf, size_t len) {
    struct iovec l = { (void *)buf, len }, r = { (void *)addr, len };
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

/* ---------------- maps / 模块基址 ---------------- */
/* 取第一个映射到该名字的段起始地址，并按 (p_vaddr - p_offset) 修正 */
static unsigned long module_base(pid_t pid, const char *name) {
    char p[64], line[1024];
    snprintf(p, sizeof(p), "/proc/%d/maps", pid);
    FILE *f = fopen(p, "r");
    if (!f) return 0;
    unsigned long base = 0;
    while (fgets(line, sizeof(line), f)) {
        if (!strstr(line, name)) continue;
        unsigned long s = strtoul(line, NULL, 16);
        /* 行格式：start-end perms offset dev inode path */
        unsigned long off = 0;
        char perms[5] = {0};
        if (sscanf(line, "%lx-%*lx %4s %lx", &s, perms, &off) >= 3)
            base = s - off;            /* .text 段 p_offset 通常为 0，等价于 s */
        else
            base = s;
        break;
    }
    fclose(f);
    return base;
}

/* ---------------- ELF 符号解析（本地文件） ---------------- */
static unsigned long elf_symbol_value(const char *path, const char *want, int *found) {
    *found = 0;
    int fd = open(path, O_RDONLY);
    if (fd < 0) return 0;

    struct stat st;
    if (fstat(fd, &st) < 0 || st.st_size < (off_t)sizeof(Elf64_Ehdr)) { close(fd); return 0; }
    unsigned char *map = malloc((size_t)st.st_size);
    if (!map) { close(fd); return 0; }
    ssize_t got = 0;
    while (got < st.st_size) {
        ssize_t n = read(fd, map + got, (size_t)(st.st_size - got));
        if (n <= 0) break;
        got += n;
    }
    close(fd);
    if (got != st.st_size) { free(map); return 0; }

    const Elf64_Ehdr *eh = (const Elf64_Ehdr *)map;
    if (memcmp(eh->e_ident, ELFMAG, SELFMAG) || eh->e_machine != EM_AARCH64) { free(map); return 0; }

    /* 用 PT_LOAD 把 vaddr 映射到文件偏移 */
    const Elf64_Phdr *ph = (const Elf64_Phdr *)(map + eh->e_phoff);
    const Elf64_Dyn *dyn = NULL;
    for (int i = 0; i < eh->e_phnum; i++)
        if (ph[i].p_type == PT_DYNAMIC) { dyn = (const Elf64_Dyn *)(map + ph[i].p_offset); break; }
    if (!dyn) { free(map); return 0; }

    const Elf64_Sym *symtab = NULL;
    const char *strtab = NULL;
    unsigned long syment = sizeof(Elf64_Sym);
    unsigned long nsym = 0;

    for (const Elf64_Dyn *d = dyn; d->d_tag != DT_NULL; d++) {
        switch (d->d_tag) {
            case DT_SYMTAB: symtab = (const Elf64_Sym *)(map + d->d_un.d_ptr); break;
            case DT_STRTAB: strtab = (const char *)(map + d->d_un.d_ptr); break;
            case DT_SYMENT: syment = d->d_un.d_val; break;
            case DT_HASH: {
                const uint32_t *h = (const uint32_t *)(map + d->d_un.d_ptr);
                nsym = h[1];                       /* nchain = 符号数 */
                break;
            }
            default: break;
        }
    }
    if (!symtab || !strtab) { free(map); return 0; }
    if (nsym == 0 && strtab > (const char *)symtab)
        nsym = (unsigned long)(strtab - (const char *)symtab) / syment;

    unsigned long out = 0;
    for (unsigned long i = 0; i < nsym; i++) {
        const Elf64_Sym *s = (const Elf64_Sym *)((const char *)symtab + i * syment);
        if (s->st_name == 0 || s->st_shndx == SHN_UNDEF) continue;
        const char *nm = strtab + s->st_name;
        /* 版本化符号 name@@VER */
        size_t k = 0;
        while (nm[k] && nm[k] != '@') k++;
        if (k == strlen(want) && strncmp(nm, want, k) == 0) { out = s->st_value; *found = 1; break; }
    }

    free(map);
    return out;
}

/* ---------------- svc 跳板 ---------------- */
static unsigned long find_svc_gadget(pid_t pid, unsigned long start, size_t size) {
    unsigned char buf[4096];
    for (size_t off = 0; off + 8 <= size; off += sizeof(buf)) {
        size_t n = (size - off < sizeof(buf)) ? size - off : sizeof(buf);
        if (mem_read(pid, start + off, buf, n) != (ssize_t)n) continue;
        for (size_t i = 0; i + 8 <= n; i += 4) {
            uint32_t a, b;
            memcpy(&a, buf + i, 4);
            memcpy(&b, buf + i + 4, 4);
            if (a == 0xD4000001u && b == 0xD65F03C0u) return start + off + i;   /* svc #0 ; ret */
        }
    }
    return 0;
}

/* ---------------- 主流程 ---------------- */
int main(int argc, char **argv) {
    if (argc < 3) {
        fprintf(stderr, "usage: %s <pid> <so_path> [libc] [libdl]\n", argv[0]);
        return 1;
    }
    pid_t pid = (pid_t)atol(argv[1]);
    const char *so_path = argv[2];
    const char *libc_path = argc > 3 ? argv[3] : "/system/lib64/libc.so";
    const char *libdl_path = argc > 4 ? argv[4] : "/system/lib64/libdl.so";

    int ok = 0;
    unsigned long dlopen_val = elf_symbol_value(libdl_path, "dlopen", &ok);
    if (!ok) { dlopen_val = elf_symbol_value(libdl_path, "__loader_dlopen", &ok); }
    if (!ok) { fprintf(stderr, "no dlopen in %s\n", libdl_path); return 1; }

    unsigned long svc_val = elf_symbol_value(libc_path, "mmap", &ok);
    if (!ok) fprintf(stderr, "warn: mmap symbol not found, will scan gadget\n");

    if (ptrace(PTRACE_ATTACH, pid, 0, 0) < 0) { perror("attach"); return 1; }
    int st;
    if (waitpid(pid, &st, 0) < 0) { perror("waitpid"); ptrace(PTRACE_DETACH, pid, 0, 0); return 1; }

    struct user_pt_regs saved, r;
    int restored = 0;
    if (read_regs(pid, &saved) < 0) { perror("getregs"); goto out; }
    restored = 1;

    unsigned long base_libc = module_base(pid, "libc.so");
    unsigned long base_libdl = module_base(pid, "libdl.so");
    if (!base_libc || !base_libdl) { fprintf(stderr, "module base not found\n"); goto out; }
    fprintf(stderr, "libc=%lx libdl=%lx dlopen=%lx\n", base_libc, base_libdl, dlopen_val);

    unsigned long gadget = ok ? (base_libc + svc_val) : find_svc_gadget(pid, base_libc, 0x20000);
    if (!gadget) { fprintf(stderr, "no svc gadget\n"); goto out; }

    /* 1) 远程 mmap */
    r = saved;
    r.regs[8] = SYS_MMAP;
    r.regs[0] = 0;
    r.regs[1] = PAGE_SZ;
    r.regs[2] = PROT_READ | PROT_WRITE;
    r.regs[3] = MAP_PRIVATE | MAP_ANONYMOUS;
    r.regs[4] = (unsigned long)-1;
    r.regs[5] = 0;
    r.pc = gadget;
    if (write_regs(pid, &r) < 0) { perror("setregs"); goto out; }
    if (ptrace(PTRACE_CONT, pid, 0, 0) < 0) { perror("cont"); goto out; }
    waitpid(pid, &st, 0);
    if (read_regs(pid, &r) < 0) { perror("getregs2"); goto out; }
    unsigned long remote = r.regs[0];
    if ((long)remote < 0) { fprintf(stderr, "remote mmap failed: %ld\n", (long)remote); goto out; }
    fprintf(stderr, "remote page=%lx\n", remote);

    /* 2) 写路径 + 预留栈 */
    unsigned char *page = calloc(1, PAGE_SZ);
    if (!page) goto out;
    strncpy((char *)page + 0x100, so_path, 0xE00 - 1);
    if (mem_write(pid, remote, page, PAGE_SZ) != (ssize_t)PAGE_SZ) {
        fprintf(stderr, "write page failed: %s\n", strerror(errno));
        free(page);
        goto out;
    }
    free(page);

    /* 3) 调 dlopen(path, RTLD_NOW) */
    r = saved;
    r.regs[0] = remote + 0x100;
    r.regs[1] = RTLD_NOW;
    r.regs[2] = 0;
    r.pc = base_libdl + dlopen_val;
    r.sp = (remote + PAGE_SZ - 0x100) & ~(unsigned long)0xF;
    if (write_regs(pid, &r) < 0) { perror("setregs3"); goto out; }
    if (ptrace(PTRACE_CONT, pid, 0, 0) < 0) { perror("cont3"); goto out; }
    waitpid(pid, &st, 0);
    if (read_regs(pid, &r) == 0)
        fprintf(stderr, "dlopen -> 0x%lx (stop sig %d)\n",
                r.regs[0], WIFSTOPPED(st) ? WSTOPSIG(st) : -1);

out:
    if (restored) write_regs(pid, &saved);
    ptrace(PTRACE_DETACH, pid, 0, 0);
    return 0;
}
