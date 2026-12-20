# 06 输入注入：内核触摸与 uinput

> **适用版本**：Android 8.0–16；`/dev/input` 协议 B（slot）；uinput 内核 `CONFIG_INPUT_UINPUT=y`　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：root 或内核态；目标 UI 使用标准 `MotionEvent`（含 Unity/UE）

## 原理

游戏的"手指"最终变成 `struct input_event`。注入点在链条上的位置决定隐蔽性与兼容性：

```text
应用层 MotionEvent  ←  InputDispatcher  ←  InputReader  ←  /dev/input/eventN  ←  硬件
        ↑ ①hook            ↑ ②hook              ↑ ③uinput虚拟设备      ↑ ④直写
```

越靠右下（靠近硬件）越难被应用层识别，但越依赖 root/内核。**自瞄、走位、自动操作**都用这条链。

## 1. 通道对比

| 通道 | 实现 | 隐蔽性 | 兼容性 | 适用 |
|---|---|---|---|---|
| ① `InputDispatcher` hook | 注入游戏进程，hook `publishMotionEvent` | 中（应用层可查 `getDeviceId`） | 高 | so 注入场景 |
| ② `InputReader` hook | 注入 `system_server` | 高 | 中（需 system 权限） | 框架级方案 |
| ③ uinput 虚拟设备 | 内核创建 `/dev/input/eventX` | 高（走完整 InputReader 栈） | 高 | 主流方案 |
| ④ 直写真实设备节点 | 写厂商触摸屏 event 节点 | 最高 | 低（坐标范围、协议因机型而异） | 内核触摸 |
| ⑤ `adb shell input` | `input tap x y` | 低（进程可见、延迟高） | 高 | 原型验证 |

## 2. `/dev/input` 协议要点

```c
struct input_event { struct timeval time; __u16 type, code; __s32 value; };
/* 布局随 ABI 变：64 位下 timeval 16 字节 + type@16 + code@18 + value@20 = 24 字节；
 * 32 位下 timeval 8 字节 + type@8 + code@10 + value@12 = 16 字节。
 * 两端 ABI 必须一致，否则每次 write() 会错位 8 字节，表现为"事件全乱"。 */
```

触摸用**协议 B（slot）**，一段完整按下-移动-抬起：

```text
EV_ABS ABS_MT_SLOT        0
EV_ABS ABS_MT_TRACKING_ID <新 id>
EV_ABS ABS_MT_POSITION_X  <x>
EV_ABS ABS_MT_POSITION_Y  <y>
EV_ABS ABS_MT_TOUCH_MAJOR <面积>
EV_ABS ABS_MT_PRESSURE    <p>
EV_KEY BTN_TOUCH          1
EV_SYN SYN_REPORT         0

... 移动时只发 POSITION_X/Y + TOUCH_MAJOR + PRESSURE + SYN_REPORT ...

EV_ABS ABS_MT_TRACKING_ID -1
EV_KEY BTN_TOUCH          0
EV_SYN SYN_REPORT         0
```

顺序要点：`ABS_MT_SLOT` 必须先于 `ABS_MT_TRACKING_ID`（否则 id 落到别的 slot 上）；`SYN_REPORT` 是"这一帧到此为止"的边界，漏发则 InputReader 收不到完整帧。多指时每次切换手指都要先重发 `ABS_MT_SLOT`，包括抬起时。
<!-- fix: 原序列缺 ABS_MT_TOUCH_MAJOR，但 §5 检测面又要求"面积随机化"，没有该轴就没有面积可随机；补上并与模板能力位对齐 -->

坐标换算（错在这里会出现"点了没反应"）：

```c
int ax, ay;                                  /* 屏幕像素 */
struct input_absinfo xi, yi;
if (ioctl(fd, EVIOCGABS(ABS_MT_POSITION_X), &xi) < 0) return -1;
if (ioctl(fd, EVIOCGABS(ABS_MT_POSITION_Y), &yi) < 0) return -1;
int ex = xi.minimum + (long)ax * (xi.maximum - xi.minimum) / (screen_w - 1);
int ey = yi.minimum + (long)ay * (yi.maximum - yi.minimum) / (screen_h - 1);
```
<!-- fix: 原文只 EVIOCGABS 了 X 轴却用同一份 ai 算 Y，X/Y 量程不同的设备（很常见）Y 轴会算错；另 ioctl 返回值未检查，设备不支持该轴时 ai 是未初始化栈值 -->

`EVIOCGABS(code)` 的展开是 `_IOR('E', 0x40+code, struct input_absinfo)`，参数是**轴号**而不是缓冲区大小，第三参固定传 `struct input_absinfo*`。`ABS_MT_POSITION_X` 在 NDK 头里是 `0x35`、`ABS_MT_POSITION_Y` 是 `0x36`，都真实存在。

读设备能力：

```c
/* 位图长度必须按被查询的类型算：EV_ABS 需 ABS_CNT=64 位=8 字节；
 * EV_KEY 需 KEY_CNT 位（远大于 64），EV_SYN 长度 0 表示"查所有事件类型" */
unsigned long absbits[(ABS_CNT + 8 * sizeof(long) - 1) / (8 * sizeof(long))] = {0};
unsigned long keybits[(KEY_CNT + 8 * sizeof(long) - 1) / (8 * sizeof(long))] = {0};
ioctl(fd, EVIOCGBIT(EV_ABS, sizeof(absbits)), absbits);   /* 判断支持哪些 ABS_* */
ioctl(fd, EVIOCGBIT(EV_KEY, sizeof(keybits)), keybits);   /* 判断有没有 BTN_TOUCH */
ioctl(fd, EVIOCGNAME(sizeof(name)), name);                /* 设备名，name 为 char[] */
```
<!-- fix: 原文 unsigned long bits[8]（64 字节）对 EV_ABS 够用但对 EV_KEY 太小（KEY_CNT 远大于 512 位），内核只会填满传入长度，超出的键位被静默截断 -->
> **待实测**：`getevent -p /dev/input/eventN` 打印的 abs 量程与 `EVIOCGABS` 读到的 `minimum/maximum` 是否一致；部分 ROM 的 InputReader 会再套一层显示变换，量程对但点击仍偏移时按 `getevent -l` 的实际坐标反推。

## 3. uinput 虚拟设备（推荐主线）

```c
int fd = open("/dev/uinput", O_WRONLY | O_NONBLOCK);
if (fd < 0) return -1;                  /* 权限/节点不存在，先看 ls -lZ /dev/uinput */
ioctl(fd, UI_SET_EVBIT, EV_ABS);
ioctl(fd, UI_SET_EVBIT, EV_KEY);
ioctl(fd, UI_SET_EVBIT, EV_SYN);        /* 内核默认已开，写上无害 */
ioctl(fd, UI_SET_ABSBIT, ABS_MT_SLOT);
ioctl(fd, UI_SET_ABSBIT, ABS_MT_TRACKING_ID);
ioctl(fd, UI_SET_ABSBIT, ABS_MT_POSITION_X);
ioctl(fd, UI_SET_ABSBIT, ABS_MT_POSITION_Y);
ioctl(fd, UI_SET_ABSBIT, ABS_MT_TOUCH_MAJOR);
ioctl(fd, UI_SET_ABSBIT, ABS_MT_PRESSURE);
ioctl(fd, UI_SET_KEYBIT, BTN_TOUCH);

struct uinput_abs_setup ax = { .code = ABS_MT_POSITION_X, .absinfo = { .minimum = 0, .maximum = 32767 } };
struct uinput_abs_setup ay = { .code = ABS_MT_POSITION_Y, .absinfo = { .minimum = 0, .maximum = 32767 } };
struct uinput_abs_setup at = { .code = ABS_MT_TRACKING_ID, .absinfo = { .minimum = -1, .maximum = 65535 } };
ioctl(fd, UI_ABS_SETUP, &ax);
ioctl(fd, UI_ABS_SETUP, &ay);
ioctl(fd, UI_ABS_SETUP, &at);           /* 见下方版本门槛 */

struct uinput_setup us;
memset(&us, 0, sizeof(us));
us.id.bustype = BUS_VIRTUAL;
us.id.vendor = 0x04f3; us.id.product = 0x0001;
snprintf(us.name, sizeof(us.name), "%s", "kb_touch");   /* us.name 是 char[80] */
ioctl(fd, UI_DEV_SETUP, &us);
ioctl(fd, UI_DEV_CREATE);
```

**版本门槛（关键）**：`UI_DEV_SETUP` / `UI_ABS_SETUP` / `UI_GET_VERSION` 是同一批加入的，对应 uinput 协议版本 5，落在 **Linux 4.5**（v4.4 的 `UINPUT_VERSION` 仍是 4，头里没有这三个 ioctl）。不要背内核版本号，运行时判：

```c
unsigned int uv = 0;
if (ioctl(fd, UI_GET_VERSION, &uv) == 0 && uv >= 5) {
    /* 走 UI_DEV_SETUP + UI_ABS_SETUP */
} else {
    /* 老接口：填 struct uinput_user_dev（含 absmin/absmax/absfuzz/absflat 数组）
     * 后 write(fd, &uud, sizeof(uud))，再 UI_DEV_CREATE */
}
```
<!-- fix: 原文写"内核 4.19+ 提供 UI_ABS_SETUP"，实际是 uinput 协议版本 5 / Linux 4.5；且厂商内核回移很常见，背版本号必错，应改用 UI_GET_VERSION 判定 -->

| 点 | 说明 |
|---|---|
| 设备名 | 与真实触摸屏同名，降低"设备白名单"命中 |
| `vendor/product` | 伪造为常见触摸 IC；注意它只影响 `InputDevice.getVendorId/getProductId`，不影响 `getDeviceId` |
| 时序 | `struct input_event.time` 由内核填，uinput 会**忽略**用户态写入的时间戳（内核文档原文 "timestamp values below are ignored"），别在这上面做文章 |
| 压力/面积 | `ABS_MT_PRESSURE` 给 30–80、`ABS_MT_TOUCH_MAJOR` 给对应像素尺度并各自随机，恒定值易被识别 |
| 轨迹 | 直线不自然，用二次贝塞尔插值 + 微抖动 |
| 创建后 | `UI_DEV_CREATE` 到设备可用之间有注册延迟，立刻写事件会丢；`usleep(100ms)` 起步，稳妥用 1s 或轮询 `UI_GET_SYSNAME` 出现 |


完整可编译实现见 `templates/08-uinput/uinput_touch.c`。

## 4. 应用层 hook（无 uinput 权限时）

```c
/* 目标符号随 AOSP 版本变化，务必按目标 libinputflinger 的符号表核对
 * android::InputDispatcher::publishMotionEvent(...) */
```

Java 侧（需 Zygisk/LSPosed）：

```java
XposedHelpers.findAndHookMethod("android.view.View", lpparam.classLoader,
    "dispatchTouchEvent", MotionEvent.class, new XC_MethodHook() {
      protected void beforeHookedMethod(MethodHookParam p) {
        MotionEvent e = (MotionEvent) p.args[0];
        if (synthEnabled && shouldOverride(e)) p.setResult(false);   /* 吞掉真实事件 */
      }
    });
```

自己构造事件走 `InputManager.injectInputEvent` 需要 `INJECT_EVENTS` 签名权限，普通 app 拿不到，只在 system 进程内可行。

## 5. 检测面

| 检测点 | 现象 | 收敛 |
|---|---|---|
| `MotionEvent.getDeviceId()` | 指向虚拟设备 id（由 EventHub 按 `eventN` 分配，新建设备号必然偏大/不连续） | vendor/product 伪装对它无效；只能 hook `getDeviceId`，或改走通道④ |
| `getSource()` | 与设备能力失配 | 显式设置 `SOURCE_TOUCHSCREEN` |
| 事件时序 | 事件间隔过于规整（uinput 想多快就多快，没有真实触摸控制器的扫描周期） | 按真实设备的扫描周期重采样 + 间隔抖动，别写死频率 |
<!-- fix: 原文"固定 1000Hz，人类为 60–120Hz"两个数字都是臆造：uinput 没有固定上报频率，真实触摸扫描率也随机型而变；改为方法描述 -->
| 压力/面积恒定 | `PRESSURE` 与 `SIZE` 恒定 | 随机化 |
| 轨迹 | 完美直线/圆弧 | 贝塞尔 + 手抖噪声 |
| `/proc/bus/input/devices` | 陌生设备名 | 名字对齐真实触摸屏 |
| 触摸屏交叉校验 | 内核同时读真实节点比对 | 走直写真实节点（通道④）或内核 hook 伪造两份读数 |

## 验收

- `getevent -p` 能看到虚拟设备且能力位正确；
- 点击游戏内按钮成功率 > 99%（连续 200 次）；
- 滑动轨迹在录屏中呈曲线；
- 目标反作弊运行 30 分钟无异常告警。

## 关联

- 内核侧支撑 → [05 内核模块与硬件断点](05-内核模块与硬件断点.md)
- 自动操作 → [features/D-移动与玩法类](../features/D-移动与玩法类.md)
- 模板 → `templates/08-uinput`
