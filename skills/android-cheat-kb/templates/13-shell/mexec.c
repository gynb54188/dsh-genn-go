/* mexec：把 stdin 的 ELF 写入 memfd 并直接执行，全程不落磁盘
 * 编译：aarch64-linux-android29-clang -static -Os -o mexec mexec.c
 * 用法：dd ... | ./mexec --argv0 "[kworker/0:1]" <程序参数...>
 *
 * 失败回退：若内核禁 memfd 执行（vm.memfd_noexec / MFD_NOEXEC_SEAL），
 *   execveat 返回 EACCES/EPERM，此时退到 /tmp 落地再 exec（由调用方负责清理）。
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <fcntl.h>
#include <sys/syscall.h>
#include <sys/stat.h>

#ifndef SYS_memfd_create
#define SYS_memfd_create 279
#endif
#ifndef SYS_execveat
#define SYS_execveat 281
#endif

#define COPY_BUF (64 * 1024)

static int copy_stdin_to_fd(int fd) {
    char *buf = malloc(COPY_BUF);
    if (!buf) return -1;
    ssize_t n;
    while ((n = read(STDIN_FILENO, buf, COPY_BUF)) > 0) {
        ssize_t off = 0;
        while (off < n) {
            ssize_t w = write(fd, buf + off, (size_t)(n - off));
            if (w <= 0) { free(buf); return -1; }
            off += w;
        }
    }
    free(buf);
    return (n < 0) ? -1 : 0;
}

int main(int argc, char **argv) {
    const char *argv0 = "[kworker/0:1]";
    int arg_start = 1;

    if (argc > 2 && strcmp(argv[1], "--argv0") == 0) {
        argv0 = argv[2];
        arg_start = 3;
    }

    /* 构造子进程 argv：argv0 + 其余参数 */
    char **av = calloc((size_t)(argc - arg_start + 2), sizeof(char *));
    if (!av) return 1;
    av[0] = (char *)argv0;
    for (int i = arg_start; i < argc; i++) av[i - arg_start + 1] = argv[i];
    char *const *envp = (char *const *)environ;

    int fd = (int)syscall(SYS_memfd_create, "m", 0);
    if (fd < 0) { perror("memfd_create"); return 1; }

    if (copy_stdin_to_fd(fd) < 0) { perror("copy"); return 1; }
    if (lseek(fd, 0, SEEK_SET) < 0) { perror("lseek"); return 1; }

    /* 首选：execveat(fd, "", argv, envp, AT_EMPTY_PATH) */
    syscall(SYS_execveat, fd, "", av, envp, AT_EMPTY_PATH);
    int e1 = errno;

    /* 回退 1：/proc/self/fd/N */
    char path[64];
    snprintf(path, sizeof(path), "/proc/self/fd/%d", fd);
    execve(path, av, envp);
    int e2 = errno;

    /* 回退 2：落地到 /data/local/tmp 再执行（调用方负责清理） */
    const char *fallback = "/data/local/tmp/.mx.XXXXXX";
    char tmp[128];
    snprintf(tmp, sizeof(tmp), "%s", fallback);
    int tfd = mkstemp(tmp);
    if (tfd >= 0) {
        if (lseek(fd, 0, SEEK_SET) == 0 && copy_stdin_to_fd(tfd) == 0) {
            fchmod(tfd, 0700);
            close(tfd);
            execve(tmp, av, envp);
        }
    }

    fprintf(stderr, "mexec: execveat=%s execve=%s fallback failed\n",
            strerror(e1), strerror(e2));
    return 1;
}
