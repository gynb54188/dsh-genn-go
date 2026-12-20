/* 内存加载器骨架：手动映射 ELF（零落地）
 * 编译：aarch64-linux-android29-clang -shared -fPIC -O2 -o libloader.so memloader.c
 * 依赖：注入权；被加载 so 需自行编译为 PIC 且避开 TLS
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <elf.h>
#include <link.h>

typedef struct {
    uintptr_t bias;          /* load bias */
    ElfW(Ehdr) *eh;
    const char *name;
} mod_t;

static void *map_segments(const void *data, size_t size, mod_t *out) {
    if (size < sizeof(ElfW(Ehdr))) return NULL;   /* fix: size 参数原先完全没用，短缓冲会越界读 e_phnum */
    const ElfW(Ehdr) *eh = (const ElfW(Ehdr) *)data;
    if (memcmp(eh->e_ident, ELFMAG, SELFMAG) != 0) return NULL;
    if (eh->e_machine != EM_AARCH64) return NULL;

    uintptr_t min_v = ~(uintptr_t)0, max_v = 0;
    for (int i = 0; i < eh->e_phnum; i++) {
        const ElfW(Phdr) *ph = (const ElfW(Phdr) *)((const char *)data + eh->e_phoff + i * eh->e_phentsize);
        if (ph->p_type != PT_LOAD) continue;
        if (ph->p_vaddr < min_v) min_v = ph->p_vaddr;
        if (ph->p_vaddr + ph->p_memsz > max_v) max_v = ph->p_vaddr + ph->p_memsz;
    }
    size_t span = max_v - min_v;
    void *base = mmap(NULL, span, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (base == MAP_FAILED) return NULL;

    for (int i = 0; i < eh->e_phnum; i++) {
        const ElfW(Phdr) *ph = (const ElfW(Phdr) *)((const char *)data + eh->e_phoff + i * eh->e_phentsize);
        if (ph->p_type != PT_LOAD) continue;
        void *dst = (char *)base + (ph->p_vaddr - min_v);
        memcpy(dst, (const char *)data + ph->p_offset, ph->p_filesz);
        if (ph->p_memsz > ph->p_filesz)
            memset((char *)dst + ph->p_filesz, 0, ph->p_memsz - ph->p_filesz);
    }
    out->bias = (uintptr_t)base - min_v;
    /* eh 仍指向调用方传入的源缓冲区：后续 relocate/protect 靠它遍历原始 phdr 表。
     * fix: 因此 data/size 的缓冲区必须在模块整个生命周期内保持有效（调用方不得 free），
     * 这一点原来没有写进注释，是最容易踩的悬空指针。 */
    out->eh = (ElfW(Ehdr) *)eh;
    return base;
}

/* 只处理 AArch64 常见重定位；TLS 类直接跳过（编译时避开 __thread）
 * fix: 返回值语义原先是"0 = 成功/无重定位 且 0 = 失败"，调用方无法区分。
 * 现在约定 0 = 成功，非 0 = 失败。 */
static int relocate(mod_t *m, void *(*resolve)(const char *)) {
    const ElfW(Ehdr) *eh = m->eh;
    for (int i = 0; i < eh->e_phnum; i++) {
        const ElfW(Phdr) *ph = (const ElfW(Phdr) *)((const char *)eh + eh->e_phoff + i * eh->e_phentsize);
        if (ph->p_type != PT_DYNAMIC) continue;

        const ElfW(Dyn) *dyn = (const ElfW(Dyn) *)(m->bias + ph->p_vaddr);
        const ElfW(Rela) *rela = NULL; size_t relasz = 0;
        const char *strtab = NULL;
        const ElfW(Sym) *symtab = NULL;
        for (; dyn->d_tag != DT_NULL; dyn++) {
            switch (dyn->d_tag) {
                case DT_RELA:   rela = (const ElfW(Rela) *)(m->bias + dyn->d_un.d_ptr); break;
                case DT_RELASZ: relasz = dyn->d_un.d_val; break;
                case DT_STRTAB: strtab = (const char *)(m->bias + dyn->d_un.d_ptr); break;
                case DT_SYMTAB: symtab = (const ElfW(Sym) *)(m->bias + dyn->d_un.d_ptr); break;
                default: break;
            }
        }
        if (!rela || !relasz) return 0;

        size_t n = relasz / sizeof(ElfW(Rela));
        for (size_t k = 0; k < n; k++) {
            const ElfW(Rela) *r = &rela[k];
            uint64_t *where = (uint64_t *)(m->bias + r->r_offset);
            switch (ELF64_R_TYPE(r->r_info)) {
                case R_AARCH64_RELATIVE:
                    *where = (uint64_t)(m->bias + r->r_addend);
                    break;
                case R_AARCH64_GLOB_DAT:
                case R_AARCH64_JUMP_SLOT: {
                    const ElfW(Sym) *sym = &symtab[ELF64_R_SYM(r->r_info)];
                    void *p = resolve(strtab + sym->st_name);
                    *where = (uint64_t)p;
                    break;
                }
                case R_AARCH64_ABS64:
                    *where = (uint64_t)(m->bias + r->r_addend);
                    break;
                default:
                    break;   /* TLS 等类型此处不处理 */
            }
        }
    }
    return 0;
}

static void run_init_array(mod_t *m) {
    const ElfW(Ehdr) *eh = m->eh;
    for (int i = 0; i < eh->e_phnum; i++) {
        const ElfW(Phdr) *ph = (const ElfW(Phdr) *)((const char *)eh + eh->e_phoff + i * eh->e_phentsize);
        if (ph->p_type != PT_DYNAMIC) continue;
        const ElfW(Dyn) *dyn = (const ElfW(Dyn) *)(m->bias + ph->p_vaddr);
        for (; dyn->d_tag != DT_NULL; dyn++) {
            if (dyn->d_tag == DT_INIT_ARRAY) {
                void (**fn)(void) = (void (**)(void))(m->bias + dyn->d_un.d_ptr);
                /* 数量需从 DT_INIT_ARRAYSZ 读，这里给出入口示意 */
                (void)fn;
            }
        }
    }
}

static void protect(mod_t *m) {
    const ElfW(Ehdr) *eh = m->eh;
    long ps = sysconf(_SC_PAGESIZE);
    for (int i = 0; i < eh->e_phnum; i++) {
        const ElfW(Phdr) *ph = (const ElfW(Phdr) *)((const char *)eh + eh->e_phoff + i * eh->e_phentsize);
        if (ph->p_type != PT_LOAD) continue;
        uintptr_t start = (m->bias + ph->p_vaddr) & ~(uintptr_t)(ps - 1);
        size_t len = (ph->p_memsz + (m->bias + ph->p_vaddr - start) + ps - 1) & ~(size_t)(ps - 1);
        int prot = 0;
        if (ph->p_flags & PF_R) prot |= PROT_READ;
        if (ph->p_flags & PF_W) prot |= PROT_WRITE;
        if (ph->p_flags & PF_X) prot |= PROT_EXEC;
        mprotect((void *)start, len, prot);
    }
    __builtin___clear_cache((char *)m->bias, (char *)m->bias + 0x1000);
    /* fix: 原代码只清 1 页指令缓存，代码段大于 4KB 时部分页仍是旧缓存；
     * 应对整个 PT_LOAD(PF_X) 范围调用 __builtin___clear_cache */
    for (int i = 0; i < eh->e_phnum; i++) {
        const ElfW(Phdr) *ph = (const ElfW(Phdr) *)((const char *)eh + eh->e_phoff + i * eh->e_phentsize);
        if (ph->p_type != PT_LOAD || !(ph->p_flags & PF_X)) continue;
        char *s = (char *)m->bias + ph->p_vaddr;
        __builtin___clear_cache(s, s + ph->p_memsz);
    }
}

/* 对外入口：从内存缓冲加载 */
void *load_from_memory(const void *data, size_t size, void *(*resolve)(const char *)) {
    mod_t m = {0};
    if (!map_segments(data, size, &m)) return NULL;
    if (relocate(&m, resolve) != 0) return NULL;
    protect(&m);
    run_init_array(&m);
    return (void *)m.bias;
}
