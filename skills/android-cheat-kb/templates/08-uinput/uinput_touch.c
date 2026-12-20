/* uinput 虚拟触摸设备骨架：创建 + 点击 + 滑动
 * 编译：aarch64-linux-android29-clang -static -O2 -o uitouch uitouch.c
 * 用法：./uitouch click <x> <y> | ./uitouch swipe <x1> <y1> <x2> <y2> <ms>
 * 依赖：root；内核 CONFIG_INPUT_UINPUT=y；/dev/uinput 可写
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <time.h>
#include <linux/uinput.h>
#include <linux/input.h>

static int g_fd = -1;
static int g_scr_w = 1080, g_scr_h = 2400;
/* fix: 原代码把 32767 写死在 to_abs 里，忽略了 UI_ABS_SETUP 的 minimum/absinfo。
 * 设备量程不是 0..32767（或 minimum 非 0）时坐标会整体偏移/越界。 */
static int g_xmin = 0, g_xmax = 32767;
static int g_ymin = 0, g_ymax = 32767;

static void emit(int type, int code, int val) {
    struct input_event ev;
    memset(&ev, 0, sizeof(ev));
    ev.type = type; ev.code = code; ev.value = val;
    /* fix: 原代码 write() != sizeof(ev) 时只 perror，非阻塞 fd 的 EAGAIN 会被当成失败刷屏，
     * 且部分写（返回 < sizeof）从未处理。改为重试 + 真错误才报。 */
    ssize_t n = write(g_fd, &ev, sizeof(ev));
    if (n != (ssize_t)sizeof(ev) && errno != EAGAIN && errno != EINTR) perror("write");
}

static int setup(void) {
    g_fd = open("/dev/uinput", O_WRONLY | O_NONBLOCK);
    if (g_fd < 0) { perror("open /dev/uinput"); return -1; }

    ioctl(g_fd, UI_SET_EVBIT, EV_ABS);
    ioctl(g_fd, UI_SET_EVBIT, EV_KEY);
    ioctl(g_fd, UI_SET_EVBIT, EV_SYN);
    ioctl(g_fd, UI_SET_ABSBIT, ABS_MT_SLOT);
    ioctl(g_fd, UI_SET_ABSBIT, ABS_MT_TRACKING_ID);
    ioctl(g_fd, UI_SET_ABSBIT, ABS_MT_POSITION_X);
    ioctl(g_fd, UI_SET_ABSBIT, ABS_MT_POSITION_Y);
    ioctl(g_fd, UI_SET_ABSBIT, ABS_MT_TOUCH_MAJOR);   // fix: 与 06 文档检测面"面积随机化"对齐，缺该轴就没有面积可随机
    ioctl(g_fd, UI_SET_ABSBIT, ABS_MT_PRESSURE);
    ioctl(g_fd, UI_SET_KEYBIT, BTN_TOUCH);

    struct uinput_abs_setup ax = { .code = ABS_MT_POSITION_X, .absinfo = { .minimum = 0, .maximum = 32767 } };
    struct uinput_abs_setup ay = { .code = ABS_MT_POSITION_Y, .absinfo = { .minimum = 0, .maximum = 32767 } };
    struct uinput_abs_setup at = { .code = ABS_MT_TRACKING_ID, .absinfo = { .minimum = -1, .maximum = 65535 } };
    struct uinput_abs_setup am = { .code = ABS_MT_TOUCH_MAJOR, .absinfo = { .minimum = 0, .maximum = 255 } };
    struct uinput_abs_setup ap = { .code = ABS_MT_PRESSURE,   .absinfo = { .minimum = 0, .maximum = 255 } };
    if (ioctl(g_fd, UI_ABS_SETUP, &ax) < 0) perror("UI_ABS_SETUP x");
    ioctl(g_fd, UI_ABS_SETUP, &ay);
    ioctl(g_fd, UI_ABS_SETUP, &at);
    ioctl(g_fd, UI_ABS_SETUP, &am);
    ioctl(g_fd, UI_ABS_SETUP, &ap);
    g_xmin = ax.absinfo.minimum; g_xmax = ax.absinfo.maximum;
    g_ymin = ay.absinfo.minimum; g_ymax = ay.absinfo.maximum;

    struct uinput_setup us;
    memset(&us, 0, sizeof(us));
    us.id.bustype = BUS_VIRTUAL;
    us.id.vendor = 0x04f3;      /* 常见触摸 IC */
    us.id.product = 0x0001;
    snprintf(us.name, sizeof(us.name), "kb_touch");
    if (ioctl(g_fd, UI_DEV_SETUP, &us) < 0) { perror("UI_DEV_SETUP"); return -1; }
    if (ioctl(g_fd, UI_DEV_CREATE) < 0) { perror("UI_DEV_CREATE"); return -1; }
    usleep(100 * 1000);         /* 等设备注册；注册失败时立刻写事件会丢 */
    return 0;
}

static void to_abs(int x, int y, int *ax, int *ay) {
    /* fix: 按设备真实量程换算（含非 0 minimum 与 -1 分母保护），不再写死 32767/1080 */
    double sx = (g_scr_w > 1) ? (double)x / (g_scr_w - 1) : 0.0;
    double sy = (g_scr_h > 1) ? (double)y / (g_scr_h - 1) : 0.0;
    if (sx < 0.0) sx = 0.0; if (sx > 1.0) sx = 1.0;
    if (sy < 0.0) sy = 0.0; if (sy > 1.0) sy = 1.0;
    *ax = g_xmin + (int)(sx * (g_xmax - g_xmin));
    *ay = g_ymin + (int)(sy * (g_ymax - g_ymin));
}

static void touch_down(int x, int y, int id) {
    int ax, ay; to_abs(x, y, &ax, &ay);
    emit(EV_ABS, ABS_MT_SLOT, 0);          /* slot 必须先于 tracking_id */
    emit(EV_ABS, ABS_MT_TRACKING_ID, id);
    emit(EV_ABS, ABS_MT_POSITION_X, ax);
    emit(EV_ABS, ABS_MT_POSITION_Y, ay);
    emit(EV_ABS, ABS_MT_TOUCH_MAJOR, 8 + rand() % 8);
    emit(EV_ABS, ABS_MT_PRESSURE, 40 + rand() % 40);
    emit(EV_KEY, BTN_TOUCH, 1);
    emit(EV_SYN, SYN_REPORT, 0);
}

static void touch_move(int x, int y) {
    int ax, ay; to_abs(x, y, &ax, &ay);
    emit(EV_ABS, ABS_MT_POSITION_X, ax);
    emit(EV_ABS, ABS_MT_POSITION_Y, ay);
    emit(EV_ABS, ABS_MT_TOUCH_MAJOR, 8 + rand() % 8);
    emit(EV_ABS, ABS_MT_PRESSURE, 40 + rand() % 40);
    emit(EV_SYN, SYN_REPORT, 0);
}

static void touch_up(void) {
    emit(EV_ABS, ABS_MT_SLOT, 0);          /* fix: 多指/多轮复用 slot 时抬起也要先选 slot */
    emit(EV_ABS, ABS_MT_TRACKING_ID, -1);
    emit(EV_KEY, BTN_TOUCH, 0);
    emit(EV_SYN, SYN_REPORT, 0);
}

static void do_click(int x, int y) {
    touch_down(x, y, 1);
    usleep(40 * 1000);
    touch_up();
}

static void do_swipe(int x1, int y1, int x2, int y2, int ms) {
    touch_down(x1, y1, 1);
    int steps = ms / 8;
    if (steps < 1) steps = 1;              /* fix: ms<8 时 steps=0，循环不执行且 t=i/steps 除零 */
    for (int i = 1; i <= steps; i++) {
        float t = (float)i / steps;
        /* 缓入缓出 + 轻微抖动，避免完美直线 */
        float e = t * t * (3 - 2 * t);
        int x = (int)(x1 + (x2 - x1) * e) + (rand() % 3 - 1);
        int y = (int)(y1 + (y2 - y1) * e) + (rand() % 3 - 1);
        touch_move(x, y);
        usleep(8 * 1000);
    }
    touch_up();
}

int main(int argc, char **argv) {
    srand((unsigned)time(NULL));
    if (setup() < 0) return 1;

    if (argc >= 4 && !strcmp(argv[1], "click")) {
        do_click(atoi(argv[2]), atoi(argv[3]));
    } else if (argc >= 7 && !strcmp(argv[1], "swipe")) {
        do_swipe(atoi(argv[2]), atoi(argv[3]), atoi(argv[4]), atoi(argv[5]), atoi(argv[6]));
    } else {
        fprintf(stderr, "usage: %s click x y | swipe x1 y1 x2 y2 ms\n", argv[0]);
    }

    ioctl(g_fd, UI_DEV_DESTROY);
    close(g_fd);
    return 0;
}
