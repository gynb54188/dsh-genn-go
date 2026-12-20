/* 内存扫描器骨架：区域解析 + f32 精确扫描 + 差分筛选
 * 编译：aarch64-linux-android29-clang -static -O2 -o scanner scanner.c
 * 用法：./scanner <pid> <float_value>
 * 依赖：root
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <sys/uio.h>

#define MAX_REGIONS 1024
#define CHUNK (64 * 1024)
#define MAX_CAND 200000

typedef struct {
    unsigned long start, end;
    char perms[5];
    unsigned long offset;
    char path[256];
} region_t;

typedef struct {
    unsigned long addr;
    float last;
} cand_t;

static cand_t g_cand[MAX_CAND];
static int g_n;

static ssize_t mem_read(pid_t pid, unsigned long addr, void *buf, size_t len) {
    struct iovec l = { buf, len }, r = { (void *)addr, len };
    return process_vm_readv(pid, &l, 1, &r, 1, 0);
}

static int parse_maps(pid_t pid, region_t *out, int max) {
    char path[64], line[1024];
    snprintf(path, sizeof(path), "/proc/%d/maps", pid);
    FILE *f = fopen(path, "r");
    if (!f) return -1;
    int n = 0;
    while (n < max && fgets(line, sizeof(line), f)) {
        unsigned long s, e, off;
        char perms[5] = {0}, p[256] = {0};
        int got = sscanf(line, "%lx-%lx %4s %lx %*s %*s %255[^\n]", &s, &e, perms, &off, p);
        if (got < 4) continue;
        if (perms[0] != 'r' || perms[1] != 'w') continue;           /* 只扫可写 */
        if (strstr(p, "dalvik") || strstr(p, "art") || strstr(p, "jit")) continue;
        if (strstr(p, "[vvar]") || strstr(p, "[stack]") || strstr(p, "[vdso]")) continue;
        out[n].start = s; out[n].end = e; out[n].offset = off;
        memcpy(out[n].perms, perms, 5);
        snprintf(out[n].path, sizeof(out[n].path), "%s", p);
        n++;
    }
    fclose(f);
    return n;
}

static int scan_f32(pid_t pid, region_t *rs, int nr, float val) {
    unsigned char *buf = malloc(CHUNK);
    if (!buf) return -1;
    g_n = 0;
    for (int i = 0; i < nr && g_n < MAX_CAND; i++) {
        for (unsigned long a = rs[i].start; a < rs[i].end && g_n < MAX_CAND; a += CHUNK) {
            size_t want = (rs[i].end - a) < CHUNK ? (rs[i].end - a) : CHUNK;
            if (mem_read(pid, a, buf, want) != (ssize_t)want) continue;
            for (size_t o = 0; o + 4 <= want; o += 4) {
                float v;
                memcpy(&v, buf + o, 4);
                if (v == val) { g_cand[g_n].addr = a + o; g_cand[g_n].last = v; g_n++; }
            }
        }
    }
    free(buf);
    return g_n;
}

/* 差分筛选：keep = 1 变大 / -1 变小 / 0 未变 */
static int filter_f32(pid_t pid, int keep) {
    int w = 0;
    for (int i = 0; i < g_n; i++) {
        float v;
        if (mem_read(pid, g_cand[i].addr, &v, 4) != 4) continue;   /* 地址已失效则丢弃 */
        int ok = (keep > 0) ? (v > g_cand[i].last) : (keep < 0) ? (v < g_cand[i].last) : (v == g_cand[i].last);
        if (ok) { g_cand[w].addr = g_cand[i].addr; g_cand[w].last = v; w++; }
    }
    g_n = w;
    return g_n;
}

int main(int argc, char **argv) {
    if (argc < 3) { fprintf(stderr, "usage: %s <pid> <float> [delta:+1|-1|0|-]\n", argv[0]); return 1; }
    pid_t pid = (pid_t)atoi(argv[1]);
    float val = strtof(argv[2], NULL);

    region_t *rs = calloc(MAX_REGIONS, sizeof(region_t));
    if (!rs) return 1;                     /* fix: 原代码未检查 calloc 返回值 */
    int nr = parse_maps(pid, rs, MAX_REGIONS);
    if (nr <= 0) { fprintf(stderr, "parse maps failed\n"); free(rs); return 1; }
    printf("regions=%d\n", nr);

    int n = scan_f32(pid, rs, nr, val);
    printf("candidates=%d\n", n);
    for (int i = 0; i < n && i < 20; i++) printf("  %lx = %f\n", g_cand[i].addr, g_cand[i].last);
    free(rs);

    /* fix: filter_f32 原先定义了却从未调用（dead code），差分筛选形同不存在。
     * 现在按第三个参数真正执行一轮筛选：+1 变大 / -1 变小 / 0 未变。 */
    if (argc >= 4 && g_n > 0) {
        int keep = atoi(argv[3]);
        int left = filter_f32(pid, keep);
        printf("after filter(%d): %d\n", keep, left);
        for (int i = 0; i < left && i < 20; i++) printf("  %lx = %f\n", g_cand[i].addr, g_cand[i].last);
    }
    return 0;
}
