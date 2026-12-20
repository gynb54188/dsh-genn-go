/* 硬件断点骨架（ARM64 / ptrace）
 * 编译：aarch64-linux-android29-clang -static -O2 -o hwbp hwbp.c
 * 用法：./hwbp <pid> <addr> [r|w|x]
 * 依赖：root；内核支持 NT_ARM_HW_BREAK / NT_ARM_HW_WATCH
 *
 * 关键事实（已按上游 v6.x 源码核对）：
 *   1) NT_ARM_HW_BREAK = 0x402（执行断点专用），NT_ARM_HW_WATCH = 0x403（读/写/读写）。
 *      0x404 是 NT_ARM_SYSTEM_CALL，用错会导致 SETREGSET 返回 -EINVAL。
 *   2) DBGBCR 的 ctrl 组装：enable[0] | privilege[2:1] | type[4:3] | BAS[12:5]
 *      BAS 是 8 位字节选择掩码：1B=0x01, 2B=0x03, 4B=0x0F, 8B=0xFF。
 *      例：EL0 执行 4 字节 = 0x1E5；EL0 写 4 字节 = 0x1F5。
 *   3) struct user_hwdebug_state 在 64 位下为 264 字节（dbg_info 4 + pad 4 + 16×16）。
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <signal.h>
#include <sys/ptrace.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <asm/ptrace.h>
#include <linux/elf.h>

#ifndef NT_ARM_HW_BREAK
#define NT_ARM_HW_BREAK 0x402
#endif
#ifndef NT_ARM_HW_WATCH
#define NT_ARM_HW_WATCH 0x403
#endif

struct hwdebug_reg {
    unsigned long long addr;
    unsigned int ctrl;
    unsigned int pad;
};

struct user_hwdebug_state {
    unsigned int dbg_info;
    unsigned int pad;
    struct hwdebug_reg dbg_regs[16];
};

/* BAS 掩码：len 字节 → (1<<len)-1，8 字节用 0xFF */
static unsigned int bas_mask(int len) {
    if (len >= 8) return 0xFFu;
    if (len <= 1) return 0x01u;
    return (1u << len) - 1u;
}

static unsigned int make_ctrl(char type, int len) {
    unsigned int c = 1u;                       /* enable */
    c |= (0x2u << 1);                          /* privilege = EL0 */
    switch (type) {
        case 'x': c |= (0x0u << 3); break;     /* execute */
        case 'r': c |= (0x1u << 3); break;     /* read */
        case 'w': c |= (0x2u << 3); break;     /* write */
        default:  c |= (0x3u << 3); break;     /* read/write */
    }
    c |= (bas_mask(len) << 5);
    return c;
}

static int pick_regset(char type) {
    return (type == 'x') ? NT_ARM_HW_BREAK : NT_ARM_HW_WATCH;
}

static int set_hwbp(pid_t pid, int regset, int idx,
                    unsigned long long addr, unsigned int ctrl) {
    struct user_hwdebug_state st;
    memset(&st, 0, sizeof(st));
    struct iovec io = { &st, sizeof(st) };

    /* 先读：拿 dbg_info 低 8 位的槽位数量，并保留其它槽位配置 */
    if (ptrace(PTRACE_GETREGSET, pid, (void *)(uintptr_t)regset, &io) < 0) {
        perror("GETREGSET");
        return -1;
    }
    int slots = st.dbg_info & 0xFF;
    if (idx >= slots || idx >= 16) {
        fprintf(stderr, "槽位越界：请求 %d，可用 %d\n", idx, slots);
        return -1;
    }

    st.dbg_regs[idx].addr = addr;
    st.dbg_regs[idx].ctrl = ctrl;
    io.iov_len = sizeof(st);

    if (ptrace(PTRACE_SETREGSET, pid, (void *)(uintptr_t)regset, &io) < 0) {
        perror("SETREGSET");
        return -1;
    }
    return 0;
}

int main(int argc, char **argv) {
    if (argc < 3) {
        fprintf(stderr, "usage: %s <pid> <addr> [r|w|x]\n", argv[0]);
        return 1;
    }
    pid_t pid = (pid_t)atoi(argv[1]);
    unsigned long long addr = strtoull(argv[2], NULL, 16);
    char type = (argc > 3) ? argv[3][0] : 'x';
    int len = (type == 'x') ? 4 : 4;           /* 执行断点内核固定 4 字节 */
    int regset = pick_regset(type);

    if (ptrace(PTRACE_ATTACH, pid, 0, 0) < 0) { perror("attach"); return 1; }
    int st; waitpid(pid, &st, 0);

    unsigned int ctrl = make_ctrl(type, len);
    if (set_hwbp(pid, regset, 0, addr, ctrl) < 0) {
        ptrace(PTRACE_DETACH, pid, 0, 0);
        return 1;
    }
    printf("hwbp armed @ %llx type=%c ctrl=0x%X regset=0x%X\n", addr, type, ctrl, regset);

    for (int hits = 0; hits < 100; hits++) {
        ptrace(PTRACE_CONT, pid, 0, 0);
        if (waitpid(pid, &st, 0) < 0) break;
        if (WIFEXITED(st) || WIFSIGNALED(st)) { printf("target exited\n"); break; }

        int sig = WSTOPSIG(st);
        siginfo_t si;
        memset(&si, 0, sizeof(si));
        ptrace(PTRACE_GETSIGINFO, pid, 0, &si);

        struct user_pt_regs r;
        struct iovec io = { &r, sizeof(r) };
        if (ptrace(PTRACE_GETREGSET, pid, (void *)(uintptr_t)NT_PRSTATUS, &io) == 0)
            printf("hit #%d sig=%d pc=%llx x0=%llx si_addr=%p\n", hits, sig,
                   (unsigned long long)r.pc, (unsigned long long)r.regs[0], si.si_addr);

        if (sig == SIGTRAP) continue;          /* 断点命中：继续 */
        ptrace(PTRACE_CONT, pid, 0, sig);      /* 其它信号原样转发 */
    }

    set_hwbp(pid, regset, 0, 0, 0);            /* 卸断点 */
    ptrace(PTRACE_DETACH, pid, 0, 0);
    return 0;
}
