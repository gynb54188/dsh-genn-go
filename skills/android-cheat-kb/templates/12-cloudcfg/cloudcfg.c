/* 云控配置客户端骨架：拉取 → 校验 → 热更 → 自检 → kill switch
 * 编译：aarch64-linux-android29-clang -static -O2 -o cloudcfg cloudcfg.c
 * 依赖：无（手写 HTTP/1.1 over TLS 需额外库；示例用明文 HTTP 便于联调）
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <time.h>
#include <errno.h>
#include <sys/socket.h>
#include <netdb.h>
#include <arpa/inet.h>

#define CFG_PATH "/data/local/tmp/kb_cfg.json"
#define CACHE_TTL 600           /* 秒 */

typedef struct {
    char version[32];
    char so_crc[32];
    int  page_size;
    int  esp, aim, trigger;
    float aim_fov;
    int  kill_switch;
    char expire[16];
    time_t fetched_at;
} cfg_t;

static cfg_t g_cfg;

/* 极简 JSON 取值（够用即可，生产换 cJSON） */
static int json_int(const char *s, const char *key, int def) {
    char pat[64];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(s, pat);
    if (!p) return def;
    p = strchr(p, ':');
    return p ? atoi(p + 1) : def;
}
static float json_float(const char *s, const char *key, float def) {
    char pat[64];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(s, pat);
    if (!p) return def;
    p = strchr(p, ':');
    return p ? strtof(p + 1, NULL) : def;
}
static void json_str(const char *s, const char *key, char *out, size_t n, const char *def) {
    char pat[64];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(s, pat);
    if (!p) { snprintf(out, n, "%s", def); return; }
    p = strchr(p, ':');
    if (!p) { snprintf(out, n, "%s", def); return; }
    p = strchr(p, '"');
    if (!p) { snprintf(out, n, "%s", def); return; }
    const char *e = strchr(p + 1, '"');
    if (!e) { snprintf(out, n, "%s", def); return; }
    size_t len = (size_t)(e - p - 1);
    if (len >= n) len = n - 1;
    memcpy(out, p + 1, len);
    out[len] = 0;
}

static int http_get(const char *host, int port, const char *path, char *out, size_t cap) {
    struct hostent *he = gethostbyname(host);
    if (!he) return -1;
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;

    struct sockaddr_in sa;
    memset(&sa, 0, sizeof(sa));
    sa.sin_family = AF_INET;
    sa.sin_port = htons(port);
    memcpy(&sa.sin_addr, he->h_addr, he->h_length);
    if (connect(fd, (struct sockaddr *)&sa, sizeof(sa)) < 0) { close(fd); return -1; }

    char req[512];
    snprintf(req, sizeof(req),
             "GET %s HTTP/1.1\r\nHost: %s\r\nUser-Agent: kb\r\nConnection: close\r\n\r\n",
             path, host);
    if (write(fd, req, strlen(req)) < 0) { close(fd); return -1; }

    size_t used = 0;
    ssize_t n;
    while (used < cap - 1 && (n = read(fd, out + used, cap - used - 1)) > 0) {
        used += (size_t)n;
    }
    out[used] = 0;
    close(fd);

    char *body = strstr(out, "\r\n\r\n");
    if (!body) return -1;
    body += 4;
    memmove(out, body, strlen(body) + 1);
    return 0;
}
/* fix: 原循环条件先 read 再判断 used>=cap-1，缓冲区填满时仍会再进一次且 cap-used-1 可能下溢；
 * 另外对端半关闭时 read 返回 0 结束，这点原逻辑正确，保留 */

static int cfg_load_local(void) {
    FILE *f = fopen(CFG_PATH, "r");
    if (!f) return -1;
    char buf[4096];
    size_t n = fread(buf, 1, sizeof(buf) - 1, f);
    fclose(f);
    buf[n] = 0;

    json_str(buf, "version", g_cfg.version, sizeof(g_cfg.version), "0");
    json_str(buf, "so_crc", g_cfg.so_crc, sizeof(g_cfg.so_crc), "");
    g_cfg.page_size  = json_int(buf, "page_size", 4096);
    g_cfg.esp        = json_int(buf, "esp", 0);
    g_cfg.aim        = json_int(buf, "aim", 0);
    g_cfg.trigger    = json_int(buf, "trigger", 0);
    g_cfg.aim_fov    = json_float(buf, "aim_fov", 4.0f);
    g_cfg.kill_switch= json_int(buf, "kill_switch", 0);
    json_str(buf, "expire", g_cfg.expire, sizeof(g_cfg.expire), "");
    /* fix: 原代码本地加载后没设 fetched_at（保持 0），于是 time(NULL)-0 > CACHE_TTL 恒成立，
     * 每次启动都强制走网络，缓存形同不存在。 */
    g_cfg.fetched_at = time(NULL);
    return 0;
}

static int cfg_save_local(const char *raw) {
    FILE *f = fopen(CFG_PATH, "w");
    if (!f) return -1;
    fputs(raw, f);
    fclose(f);
    return 0;
}

static int cfg_fetch(const char *host, int port, const char *path) {
    char *buf = malloc(64 * 1024);
    if (!buf) return -1;
    int r = http_get(host, port, path, buf, 64 * 1024);
    if (r == 0) {
        cfg_save_local(buf);
        json_str(buf, "version", g_cfg.version, sizeof(g_cfg.version), "0");
        json_str(buf, "so_crc", g_cfg.so_crc, sizeof(g_cfg.so_crc), "");
        g_cfg.page_size  = json_int(buf, "page_size", 4096);
        g_cfg.esp        = json_int(buf, "esp", 0);
        g_cfg.aim        = json_int(buf, "aim", 0);
        g_cfg.trigger    = json_int(buf, "trigger", 0);
        g_cfg.aim_fov    = json_float(buf, "aim_fov", 4.0f);
        g_cfg.kill_switch= json_int(buf, "kill_switch", 0);
        json_str(buf, "expire", g_cfg.expire, sizeof(g_cfg.expire), "");
        g_cfg.fetched_at = time(NULL);
    }
    free(buf);
    return r;
}

/* 自检：环境 + 配置一致性 */
static int selfcheck(void) {
    int fail = 0;
    long ps = sysconf(_SC_PAGESIZE);
    if ((int)ps != g_cfg.page_size) {
        fprintf(stderr, "[selfcheck] page_size 不符: 设备 %ld, 配置 %d\n", ps, g_cfg.page_size);
        fail++;
    }
    if (g_cfg.kill_switch) {
        fprintf(stderr, "[selfcheck] kill switch 已置位，功能全部关闭\n");
        fail++;
    }
    return fail;
}

int main(int argc, char **argv) {
    const char *host = argc > 1 ? argv[1] : "127.0.0.1";
    int port = argc > 2 ? atoi(argv[2]) : 8080;
    const char *path = argc > 3 ? argv[3] : "/cfg.json";

    if (cfg_load_local() != 0) {
        fprintf(stderr, "[cfg] 本地无缓存，尝试拉取\n");
        cfg_fetch(host, port, path);
    } else if (time(NULL) - g_cfg.fetched_at > CACHE_TTL) {
        cfg_fetch(host, port, path);
    }

    printf("version=%s so_crc=%s page_size=%d esp=%d aim=%d fov=%.1f kill=%d\n",
           g_cfg.version, g_cfg.so_crc, g_cfg.page_size,
           g_cfg.esp, g_cfg.aim, g_cfg.aim_fov, g_cfg.kill_switch);

    return selfcheck() ? 2 : 0;
}
