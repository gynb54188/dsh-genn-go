/* VPN 封包层骨架：tun 读写 + SSL 明文 hook
 * 编译（进程内部分）：aarch64-linux-android29-clang -shared -fPIC -O2 -o libvpn.so vpn_hook.c
 * Java 侧 VpnService 见 launch/08
 * 依赖：root（SSL hook）；tun 由 Java 侧建立后把 fd 传入
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <pthread.h>
#include <android/log.h>

#define TAG "kb-vpn"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)

#define BUF_SIZE 32767

/* ---------- 1. tun 转发循环 ---------- */
static volatile int g_running = 1;

static void *tun_loop(void *arg) {
    int fd = *(int *)arg;
    unsigned char *buf = malloc(BUF_SIZE);
    if (!buf) return NULL;

    while (g_running) {
        ssize_t n = read(fd, buf, BUF_SIZE);
        if (n <= 0) {
            if (errno == EAGAIN || errno == EINTR) continue;
            break;
        }
        /* IP 头：version/ihl/proto/src/dst */
        if (n < 20) continue;
        unsigned char ver = buf[0] >> 4;
        if (ver != 4) continue;              /* IPv6 需单独处理 */
        int ihl = (buf[0] & 0x0F) * 4;
        if (ihl < 20 || ihl > n) continue;   /* fix: ihl 原先算出来完全没用，畸形/截断包会被当正常包处理 */
        unsigned char proto = buf[9];
        /* fix: buf[] 是 unsigned char，但移位后仍按 int 提升，源地址最高字节 >=0x80 时
         * 得到负值，%08x 会打成 ffffff..；显式转 unsigned 修掉 */
        unsigned int src = ((unsigned)buf[12] << 24) | ((unsigned)buf[13] << 16) | ((unsigned)buf[14] << 8) | (unsigned)buf[15];
        unsigned int dst = ((unsigned)buf[16] << 24) | ((unsigned)buf[17] << 16) | ((unsigned)buf[18] << 8) | (unsigned)buf[19];
        LOGI("pkt len=%zd ihl=%d proto=%u %08x -> %08x", n, ihl, proto, src, dst);

        /* TODO: 维护 TCP/UDP 状态机，或交给 tun2socks 类库
         * 简化：UDP 直接转发，TCP 走本地代理 */
        write(fd, buf, n);
    }
    free(buf);
    return NULL;
}

/* ---------- 2. SSL 明文 hook ---------- */
typedef struct ssl_st SSL;
static int (*orig_SSL_write)(SSL *, const void *, int);
static int (*orig_SSL_read)(SSL *, void *, int);

__attribute__((used))   /* fix: 仅由 ssl_hook_install 里的 TODO 注释提及，抑制 unused-function 告警 */
static void hexdump(const char *tag, const void *p, int n) {
    const unsigned char *b = p;
    char line[128];
    int off = 0;
    /* fix: 原先 snprintf 的返回值会累加到 off 且无上界检查，off 超过 sizeof(line) 后
     * sizeof(line) - off 下溢成巨大的 size_t，snprintf 越界写栈。同时原来只 dump 前 16 字节。 */
    for (int i = 0; i < n && i < 256; i += 16) {
        int room = (int)sizeof(line) - off;
        int w = 0;
        for (int k = i; k < i + 16 && k < n && k < 256; k++) {
            if (room - w < 4) break;
            w += snprintf(line + off + w, (size_t)(room - w), "%02x ", b[k]);
        }
        off += w;
        if (off >= (int)sizeof(line) - 1) break;
    }
    line[off < (int)sizeof(line) ? off : (int)sizeof(line) - 1] = '\0';
    LOGI("%s(%d): %s", tag, n, line);
}

__attribute__((used)) static int my_SSL_write(SSL *s, const void *buf, int n) {
    hexdump("TX", buf, n);
    return orig_SSL_write(s, buf, n);
}

__attribute__((used)) static int my_SSL_read(SSL *s, void *buf, int n) {
    int r = orig_SSL_read(s, buf, n);
    if (r > 0) hexdump("RX", buf, r);
    return r;
}

/* ---------- 3. 对外入口 ---------- */
__attribute__((visibility("default")))
int vpn_start(int tun_fd) {
    pthread_t t;
    int *fd = malloc(sizeof(int));
    if (!fd) return -1;
    *fd = tun_fd;
    if (pthread_create(&t, NULL, tun_loop, fd) != 0) { free(fd); return -1; }
    pthread_detach(t);
    LOGI("tun loop started fd=%d", tun_fd);
    return 0;
}

__attribute__((visibility("default")))
void vpn_stop(void) { g_running = 0; }

/* SSL hook 安装（用 ShadowHook / Dobby，示例留空） */
__attribute__((visibility("default")))
int ssl_hook_install(void) {
    /* TODO:
     * shadowhook_hook_sym_name("libssl.so", "SSL_write", (void*)my_SSL_write, (void**)&orig_SSL_write);
     * shadowhook_hook_sym_name("libssl.so", "SSL_read",  (void*)my_SSL_read,  (void**)&orig_SSL_read);
     */
    LOGI("ssl hook placeholder");
    return 0;
}
