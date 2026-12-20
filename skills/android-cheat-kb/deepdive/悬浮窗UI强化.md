# 悬浮窗 UI 强化：宿主形态、分区触摸与配置三层
> **适用版本**：Android 8.0–16（API 26–36）；ImGui 1.90+；NDK r29+（`ASurfaceControl`，API 29 起）　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：`SYSTEM_ALERT_WINDOW` 已授权（`Settings.canDrawOverlays()` 为 true）；或已取得目标进程注入权；`SurfaceControl` 路径另需一个可用 `ANativeWindow`
## 原理
内置菜单的难点不在"画出来"，而在三个互相牵连的约束：**画在哪一层**（宿主形态决定可见性与检测面）、**点得到又穿透得了**（触控分区）、**改了能存住**（配置三层）。选 `TYPE_APPLICATION_OVERLAY` 就必须用窗口几何解决触摸分区；选进程内 ImGui 没有窗口几何问题，但要自己算命中矩形并把触摸从游戏输入链路里抢出来。下文常量与签名均在本地 `android-36` 的 `android.jar`（`javap -constants`）与 NDK 30.0.16248370 `sysroot` 头文件中核对，未核对的标「待核实」并给查证命令。
## 1 三种宿主形态
### 1.1 对比
| 维度 | `TYPE_APPLICATION_OVERLAY` | 进程内 ImGui（`eglSwapBuffers`） | `SurfaceControl` 直绘 |
|---|---|---|---|
| 画在哪 | 独立窗口 + 独立 Surface，SurfaceFlinger 合成到最上层 | 游戏自己的 GL 帧内，同一次交换提交 | 自建 layer（`ASurfaceControl_createFromWindow` 以窗口为父） |
| 可见性 | 盖在**所有应用窗口**之上，但低于状态栏/输入法/Toast 等系统窗口；`dumpsys window windows` 可见 | 只在目标进程画面上，不新增窗口 | 父 layer 之上，层级由 `setZOrder` 定 | <!-- fix: 原文"只盖在自家窗口之上"是错的——TYPE_APPLICATION_OVERLAY 盖在所有应用窗口之上，只是低于系统窗口；按原文理解会以为它压不住别的 App 窗口 -->
| 触控 | 窗口级：整窗吞或整窗穿透，没有形状概念 | 走游戏输入链路，可精确到控件 | 本身不吃触摸，要另开窗口收事件 |
| 帧同步 | 与游戏无同步，常见 1–3 帧延迟 | 同帧 | 靠 `setDesiredPresentTime` 与 fence，默认不同步 |
| 权限与成本 | `SYSTEM_ALERT_WINDOW`，落地最省 | 注入权，要求目标走 GL | 注入权 + API 29，自管 buffer 与 EGLImage |
| 检测面 | 窗口列表、`appops` | 函数首字节、GL 调用统计、帧时间 | `dumpsys SurfaceFlinger --list` 多出 layer |
### 1.2 常量（已核对 `android.jar`）
| 常量 | 值 | 用途 |
|---|---|---|
| `TYPE_APPLICATION_OVERLAY` | 2038 | API 26+ 唯一可用的应用级覆盖层（<26 回退 `TYPE_PHONE`=2002，26+ 需系统权限） |
| `FLAG_NOT_FOCUSABLE` | 8 | 不收按键与 IME，窗口仍可触摸 |
| `FLAG_NOT_TOUCHABLE` | 16 | 整窗不参与输入分发（穿透） |
| `FLAG_NOT_TOUCH_MODAL` | 32 | 窗口外的事件照常给下层 |
| `FLAG_WATCH_OUTSIDE_TOUCH` | 262144 | 收 `ACTION_OUTSIDE`，用于点外部收起 |

`FLAG_LAYOUT_IN_SCREEN`=256 按整屏定位。查证：`javap -constants -classpath $SDK/platforms/android-36/android.jar 'android.view.WindowManager$LayoutParams'`。
### 1.3 SurfaceControl 路径
| 函数（`android/surface_control.h`） | API | 说明 |
|---|---|---|
| `ASurfaceControl_createFromWindow(ANativeWindow*, const char*)` | 29 | 以窗口为父建 layer |
| `ASurfaceTransaction_setBuffer(t, sc, AHardwareBuffer*, acquire_fence_fd)` | 29 | 上屏内容，fence 传 -1 表示不等待 |
| `ASurfaceTransaction_setZOrder(t, sc, int32_t)` | 29 | 层级 |
| `ASurfaceTransaction_setBufferTransparency(t, sc, enum)` | 29 | `ASURFACE_TRANSACTION_TRANSPARENCY_TRANSPARENT`(0) / `_TRANSLUCENT`(1) / `_OPAQUE`(2) |
| `ASurfaceTransaction_apply(t)` | 29 | 提交整批改动 |

同族还有 `setGeometry(t, sc, ARect* src, ARect* dst)`（29，源裁剪 + 目标矩形，**已标 deprecated**，改用 `setCrop`/`setPosition`/`setScale`）与 `setPosition(t, sc, x, y)`（31，位置）。 <!-- fix: 枚举全名是 ASURFACE_TRANSACTION_TRANSPARENCY_*（原文只写 TRANSPARENT/TRANSLUCENT/OPAQUE，照抄编不过）；setGeometry 在 NDK r30 头里已标 deprecated，补注替代函数。 --> 内容链路：`AHardwareBuffer_allocate` → `eglGetNativeClientBufferANDROID` → `eglCreateImageKHR(dpy, EGL_NO_CONTEXT, EGL_NATIVE_BUFFER_ANDROID, clientBuf, attrs)` → `eglCreateWindowSurface` → GL 绘制 → `setBuffer` + fence → `apply`。`EGL_NATIVE_BUFFER_ANDROID` 为 `0x3140`（`EGL/eglext.h` 已核对）。代价是自管 buffer 生命周期：每帧一个，用完 `AHardwareBuffer_release`，且要等 OnComplete 回调后才可复用（API 36 起可用 `ASurfaceTransaction_setBufferWithRelease` 直接把回收回调挂在事务上）。

> **待实测**：`eglCreateImageKHR` 建出的 EGLImage 能否在目标驱动上重复绑定为窗口表面（部分驱动只在单次 makeCurrent 有效）。方法：连续 300 帧复用同一 EGLSurface，每帧 `glGetError()` 并用 `AHardwareBuffer_lock` 回读一个像素比对。
## 2 触控穿透与命中测试
### 2.1 `FLAG_NOT_TOUCHABLE` 与可点菜单互斥
`FLAG_NOT_TOUCHABLE` 是窗口级开关：设上，整个窗口不进入输入分发，菜单一个像素也点不到；去掉，窗口 frame 内**所有**触摸都被本窗口收走，透明区域的触摸到不了游戏。关键事实：**View 的 `onTouchEvent` 返回 false 不等于把事件还给下层窗口**——`InputDispatcher` 先把事件路由到命中的**窗口**，再交给该窗口的 `ViewRootImpl` 做视图树分发；返回 false 只意味着"本窗口内没有 View 消费"，事件在此终止，不会重新投给 Z 轴更下的另一个窗口（窗口内的 false 只会继续冒泡给父 View）。所以分区穿透只能靠**窗口几何**，不能靠返回值。

<!-- fix: 原文结论对但边界没写清，容易被读成"同一窗口内 false 也终止"。补齐：false 在窗口内的语义是继续冒泡给父 View，跨窗口才是不回落；另 FLAG_NOT_TOUCH_MODAL 也只按几何放行"窗口矩形之外"的事件，同样不改这条。 -->

### 2.2 三种分区方案
| 方案 | 结构 | 优点 | 代价 |
|---|---|---|---|
| 双窗口 | 全屏 `FLAG_NOT_TOUCHABLE` 绘制层 + 小尺寸可触摸面板层 | 绘制与交互解耦，ESP 常驻不挡操作 | 两次 `addView`，位置要同步 |
| 单窗口可移动 | 窗口尺寸 = 菜单尺寸，拖到哪点到哪 | 最简单最稳 | 展开/收起要改窗口尺寸 |
| 全屏可触摸 | 全屏窗口 + 自己判矩形 | 看似灵活 | 未命中矩形的触摸也进本窗口，游戏收不到，等于废掉操作 |

### 2.3 Android 12 的不可信触摸
Android 12 起，**非 trusted overlay 且可触摸**的窗口若对下层构成"触摸遮挡"，穿透到下层应用的那一下会被直接丢弃（本窗口自己的点击不受影响）。判定与窗口不透明度有关，框架内部常量名为 `TOUCH_OBSCURING_OPACITY`，值约 0.8——该常量**不在公开 `android.jar` 中**（上面 `javap` 未列出），属 `@hide`。

适用范围要先分清：本方案里绘制层设了 `FLAG_NOT_TOUCHABLE`，触摸直接穿透，**不进入这条判定**，所以给绘制层压 alpha 没有意义（这也是 ESP 层在 Android 12 上仍能用的原因）。真正会被拦的是**可触摸的面板层**：它压住游戏摇杆/技能键时，那几下会被丢弃。处置按代价排序：① 面板做小、默认贴边，不压主要操作区；② 面板 `LayoutParams.alpha` 压到阈值以下（代价是按钮变淡）；③ 改走进程内绘制。

<!-- fix: 原文"处置：把绘制层 alpha 压到阈值以下"与 §2.2 的双窗口方案自相矛盾——绘制层是 FLAG_NOT_TOUCHABLE，不进触摸分发就没有"遮挡下层触摸"这回事，压 alpha 不解决任何问题；被拦的是可触摸的面板层。 -->

> **待核实**：该常量确切值，以及触发条件是窗口 `alpha`、surface 不透明度还是 `InputWindowHandle` 的 trusted 标记。方法：AOSP `frameworks/base/core/java/android/view/WindowManager.java` 与 `libs/input` 下 grep 该常量；设备侧 `adb shell dumpsys input` 看 untrusted touch 输出。

### 2.4 坐标换算
| 坐标 | 来源 | 含义 |
|---|---|---|
| raw | `getRawX()` / `getRawY()`，另有 `getRawX(int)` | 相对显示左上角，已含 insets 偏移 |
| 窗口内 | `getX()` / `getY()` | 相对本窗口左上角 |
| 屏幕 | `getLocationOnScreen(int[])`、`getCurrentWindowMetrics().getBounds()` | 全屏像素 |
| 渲染 | 游戏自己的 `glViewport` / `eglQuerySurface` 尺寸 | 常与屏幕不等（720p 拉伸） |

insets 与刘海：`WindowInsets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout())` 返回 `android.graphics.Insets`（`left/top/right/bottom`，API 30+）；`LayoutParams.layoutInDisplayCutoutMode` 决定是否进刘海区（`LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES`=1、`_ALWAYS`=3）。横竖屏切换、分屏后 insets 与 bounds 都会变，必须重取不能缓存；命中测试与 ESP 投影都要用当帧 bounds，否则竖屏布局的坐标在横屏下整体偏移。

> **待实测**：目标游戏渲染分辨率与屏幕分辨率是否等比（部分游戏按高度适配、留黑边）。方法：`eglQuerySurface` 取 `EGL_WIDTH`/`EGL_HEIGHT` 分别除以 bounds 宽高，看两个比值是否一致。
### 2.5 实现：Java 悬浮窗 + 分区触摸
```java
// OverlayHost.java —— 双窗口：全屏穿透绘制层 + 小尺寸可触摸面板层（API 26+；import 略）
public final class OverlayHost {
    private final Context ctx; private final WindowManager wm;
    private View drawLayer, panelLayer;
    private WindowManager.LayoutParams drawLp, panelLp;
    private float downRawX, downRawY; private int downX, downY; private boolean attached;
    public OverlayHost(Context c) { ctx = c; wm = (WindowManager) c.getSystemService(Context.WINDOW_SERVICE); }
    private static WindowManager.LayoutParams lp(int w, int h, int flags) {
        int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(w, h, type, flags, PixelFormat.TRANSLUCENT);
        p.gravity = Gravity.TOP | Gravity.START;
        return p;
    }
    public void attach() {
        if (attached || !Settings.canDrawOverlays(ctx)) return;
        drawLp = lp(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE       // 整屏穿透，§2.1
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN);
        drawLp.alpha = 1.0f;                                                  // 绘制层是 NOT_TOUCHABLE，不进 §2.3 判定，压 alpha 无意义
        drawLayer = new EspCanvasView(ctx);
        panelLp = lp(dp(220), dp(300),                                        // 尺寸即可触摸区
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH);
        // panelLp.alpha 只有压到 TOUCH_OBSCURING_OPACITY 以下才影响 §2.3；保持 1.0 时若压住摇杆会被丢触摸
        panelLp.x = dp(8); panelLp.y = dp(120);
        panelLayer = new MenuPanel(ctx);
        try { wm.addView(drawLayer, drawLp); wm.addView(panelLayer, panelLp); attached = true; }
        catch (WindowManager.BadTokenException e) { attached = false; }       // 权限被撤
    }
    boolean onPanelTouch(MotionEvent e) {          // 拖拽 + 边界吸附 + 点外部收起
        Rect b = bounds();                                                     // API 30+ 用 getCurrentWindowMetrics，<30 回退
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downRawX = e.getRawX(); downRawY = e.getRawY();
                downX = panelLp.x; downY = panelLp.y; return true;
            case MotionEvent.ACTION_MOVE: {
                int nx = downX + Math.round(e.getRawX() - downRawX);
                int ny = downY + Math.round(e.getRawY() - downRawY);
                nx = Math.min(Math.max(nx, 0), b.width() - panelLp.width);
                ny = Math.min(Math.max(ny, 0), b.height() - panelLp.height);
                if (nx < dp(16)) nx = 0;                                      // 左吸附
                if (nx > b.width() - panelLp.width - dp(16)) nx = b.width() - panelLp.width;
                panelLp.x = nx; panelLp.y = ny;
                wm.updateViewLayout(panelLayer, panelLp);                     // 合帧节流见 §5
                return true;
            }
            case MotionEvent.ACTION_OUTSIDE: collapse(); return true;          // 靠 WATCH_OUTSIDE_TOUCH
            default: return false;
        }
    }
    private int dp(int v) { return Math.round(v * ctx.getResources().getDisplayMetrics().density); }
    private Rect bounds() {                        // 兼容 API 26–29：直接调 getCurrentWindowMetrics() 会 NoSuchMethodError
        if (Build.VERSION.SDK_INT >= 30) return wm.getCurrentWindowMetrics().getBounds();
        DisplayMetrics dm = new DisplayMetrics();
        wm.getDefaultDisplay().getRealMetrics(dm);  // API 30 起已废弃，此处仅作 <30 回退
        return new Rect(0, 0, dm.widthPixels, dm.heightPixels);
    }
    private void collapse() { /* 折叠球见 §3.2 */ }
}
```
<!-- fix: 原文在 minSdk 26 的示例里直接调 `wm.getCurrentWindowMetrics()`（API 30+），26–29 上会 NoSuchMethodError，注释里写了"<30 用 getRealMetrics"却没有实现；补 bounds() 做版本分支。 -->

## 3 布局与交互
### 3.1 拖拽、吸附与折叠球
`updateViewLayout` 每次都触发一次 relayout 往返，`ACTION_MOVE` 一秒上百个事件全打进去是纯浪费：位置写入合并到一帧一次（`View.postOnAnimation` 或 `Choreographer.postFrameCallback`），MOVE 里只更新目标值。吸附阈值取 16dp，松手时把最终 `x/y` 写进配置（§4）。折叠球不是第二个窗口，而是把面板窗口 `width/height` 改成 48dp×48dp 再 `updateViewLayout`——切窗口会闪一下并丢一次触摸序列，改尺寸不会。
### 3.2 DPI 与控件
| 量 / 控件 | Android | ImGui |
|---|---|---|
| dp → px | `dp * densityDpi / 160`，等价 `TypedValue.applyDimension(COMPLEX_UNIT_DIP, v, dm)` | 字号 `SizePixels = 18.0f * densityDpi / 160`（core/07 §1.4） |
| sp → px | `sp * scaledDensity`，用户改字号要跟着变 | `GetTextLineHeightWithSpacing()` 取行高，别写死像素 |
| 全局缩放 | — | `ImGuiStyle::ScaleAllSizes(scale)` 只调一次，每帧调会累积放大 |
| 开关 / 滑块 / 列表 | `Switch`、`SeekBar`（自带拖动）、`RecyclerView` | `Checkbox`、`SliderFloat` / `SliderInt`、`BeginChild` + `ImGuiListClipper`（500 项不裁剪一帧就是 500 次布局） |
## 4 配置持久化三层
| 层 | 载体 | 读时机 | 写时机 |
|---|---|---|---|
| 内存态 | 结构体 / `AtomicReference<Cfg>` | 每帧读，无锁 | 控件回调立即改 |
| 文件态 | `filesDir/cfg.json`（`AtomicFile`） | 启动、热重载 | 防抖 800ms + `onPause` + 进程退出 |
| 云端态 | HTTPS `cfg.json`（带 `version`） | 启动 + 每 10 分钟 | 只读，服务端权威（launch/12 §3） |

写盘三原则：**不每帧写**（置 `dirty` 位，`SystemClock.elapsedRealtime()` 距上次写 < 800ms 只更新内存）、**原子替换**（`AtomicFile.startWrite()` / `finishWrite()` / `failWrite()`，避免写一半掉电得到空文件）、**版本前置**（文件头 `cfg_ver`，先判版本再解析）。

```java
// 迁移：逐级升级；未知高版本拒绝加载，防旧客户端覆盖新字段
static Cfg load(String json) {
    Cfg c = parse(json);
    switch (c.ver) {
        case 1:  c.aimFov = 4.5f;          // v1 无 fov，补默认值
        case 2:  c.menuAlpha = 0.7f;       // v2 新增透明度
        case 3:  break;
        default: if (c.ver > 3) return Cfg.defaults();
    }
    c.ver = 3;
    return c;
}
```
> **待实测**：`AtomicFile` 在 `/data` 写满时 `finishWrite` 的行为（是否保留 `.bak`、下次 `startWrite` 是否自动回滚）。方法：`adb shell dd if=/dev/zero of=/data/local/tmp/fill` 填满分区后触发一次保存，再检查 `cfg.json` 与 `cfg.json.bak` 是否可解析。
## 5 性能
| 项 | 预算 | 做法 |
|---|---|---|
| UI 线程 | 独立 `HandlerThread` | `addView`/`updateViewLayout` 不进渲染线程 |
| draw call | ≤ 3 | 单一字体图集纹理；ESP 线与文字共用同一 drawlist |
| 字体图集 | 1 张，≤ 2048² | `GetGlyphRangesChineseSimplifiedCommon()`（约 2500 字），只 `Build()` 一次 |
| 菜单帧率 | 30fps 上限 | 脏标记：无输入时跳过重排，只画 ESP |

**ImGui 每帧重建的三个坑**：每帧 `AddFontFromMemoryTTF` → 图集反复重建、`ImTextureID` 变化导致后端重传纹理，帧时间飙到几十毫秒；每帧 `PushFont` 换字体同理；每帧改 `BeginChild` 尺寸 → `ImGuiListClipper` 反复重算可见区间。固定宽度用 `SetNextWindowSizeConstraints`，别和 `SetNextWindowSize` 混用。

> **待实测**：目标机型 60fps 下 `ImGui_ImplOpenGL3` 的真实 draw call 数。方法：`RenderDrawData` 前打印 `ImGui::GetDrawData()->CmdListsCount` 与每条 `CmdBuffer` 的 `ElemCount`；或 `adb shell dumpsys gfxinfo <pkg>` 看 GL calls 增量。
## 6 稳定性
| 故障 | 现象 | 处理 |
|---|---|---|
| 进程被杀 | 悬浮窗消失 | 前台服务 + `START_STICKY`；API 34+ 声明 `foregroundServiceType="specialUse"` 并申请 `FOREGROUND_SERVICE_SPECIAL_USE`；`onTaskRemoved` 里重新 `attach` |
| 权限丢失 | `addView` 抛 `WindowManager.BadTokenException` | catch 后 `Settings.canDrawOverlays` 复核，为 false 跳系统授权页 |
| Activity 重建 | 旋转/换语言后菜单丢失 | 宿主放 `Service`（无 Activity 即无重建）；兜底 `android:configChanges="orientation|screenSize|density|uiMode"` |
| 分屏/多窗口 | 坐标错位、菜单出屏 | 每次 `onConfigurationChanged` 重取 `getCurrentWindowMetrics().getBounds()` 并把 `x/y` 夹紧 |

`removeViewImmediate` 必须在创建该 View 的线程（UI 线程）调用，否则 `ViewRootImpl` 的线程检查会抛异常（AOSP 里是 `ViewRootImpl.CalledFromWrongThreadException`，属 `RuntimeException` 分支，**不是** `IllegalStateException`）；`removeView` 是异步的，紧接着 `addView` 同一个 View 会崩。 <!-- fix: 原文断言抛 IllegalStateException；AOSP 的线程检查抛的是 CalledFromWrongThreadException（AndroidRuntimeException 子类），类型写错会让排错方向全偏 -->

> **待实测**：该异常的确切类名（`CalledFromWrongThreadException` 是 `@hide`，本地 `android.jar` 未导出，`javap` 查不到）。方法：在子线程调一次 `removeViewImmediate`，`adb logcat` 抓 `AndroidRuntime` 段看 `Caused by:` 类名。
## 7 实现：ImGui 菜单骨架
```cpp
// menu.cpp —— ImGui 1.90+，每帧在渲染线程调用一次
#include "imgui.h"
struct Cfg { int ver = 3; bool esp = true; bool aim = false; float fov = 4.5f; };
static bool g_open = true;
static ImVec2 g_pos(40.f, 120.f);
static float g_scale = 1.0f;                     // densityDpi / 160，Init 时 ScaleAllSizes 一次生效
// 返回 true：这一帧的触摸归菜单，调用方据此 return 1 拦掉
bool menu_frame(Cfg *cfg, ImVec2 display) {
    ImGuiIO &io = ImGui::GetIO();
    io.DisplaySize = display;                    // 不用 Android 后端时手动给
    ImGui::NewFrame();
    ImGui::SetNextWindowPos(g_pos, ImGuiCond_Once);
    ImGui::SetNextWindowSizeConstraints(ImVec2(300.f * g_scale, 0.f), ImVec2(300.f * g_scale, FLT_MAX));
    ImGui::Begin("##menu", &g_open, ImGuiWindowFlags_NoCollapse | ImGuiWindowFlags_NoSavedSettings |
                                   ImGuiWindowFlags_AlwaysAutoResize);
    ImGui::InvisibleButton("##drag", ImVec2(-1.f, 26.f * g_scale));    // 自绘标题条
    if (ImGui::IsItemActive()) {
        g_pos.x += io.MouseDelta.x; g_pos.y += io.MouseDelta.y;
        ImGui::SetWindowPos(g_pos);
    }
    ImGui::SameLine(); ImGui::TextUnformatted("Menu");
    if (ImGui::CollapsingHeader("ESP", ImGuiTreeNodeFlags_DefaultOpen)) {
        ImGui::Checkbox("Box", &cfg->esp);
        ImGui::SliderFloat("FOV", &cfg->fov, 1.0f, 30.0f, "%.1f");
    }
    if (ImGui::CollapsingHeader("Aim")) ImGui::Checkbox("Enable", &cfg->aim);
    ImVec2 wp = ImGui::GetWindowPos(), ws = ImGui::GetWindowSize();
    ImGui::End();
    ImGui::Render();
    // 命中判定用窗口矩形：拖拽出界时鼠标已不在窗口内，WantCaptureMouse 会漏
    bool inside = ImGui::IsMouseHoveringRect(wp, ImVec2(wp.x + ws.x, wp.y + ws.y));
    return g_open && (inside || io.WantCaptureMouse);
}
```
接入顺序：`ImGui_ImplOpenGL3_NewFrame()` → 喂输入（Java 侧把 `MotionEvent` 换算成 `io.AddMousePosEvent` / `AddMouseButtonEvent`）→ `menu_frame()` → `ImGui_ImplOpenGL3_RenderDrawData(ImGui::GetDrawData())`。走 `AInputEvent` 的 `HandleInputEvent` 那条路见 core/07 §4。

> **待实测**：`InvisibleButton` 宽度给 `-1` 时，在 `AlwaysAutoResize` 窗口内的实际命中宽度是否等于内容宽。方法：按住标题条拖到窗口右缘外 20px 仍能移动即成立；否则改显式宽度 `ImGui::GetContentRegionAvail().x`。
## 检测面
| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 覆盖层窗口 | `dumpsys window windows` 出现 2038 | 只在非游戏界面 attach |
| 多出图层 | `dumpsys SurfaceFlinger --list` | 复用父 layer，不建新层 |
| 合成抖动 | 帧时间方差 | 降 draw call，菜单限 30fps |
| 触摸遮挡 | Android 12 不可信触摸丢弃 | 缩小小尺寸**可触摸**面板、把它压到阈值以下、或改进程内（绘制层不受影响，见 §2.3） |
## 验收
- 菜单展开时游戏内滑动与点击全部正常，双窗口方案下 0 丢事件；
- 旋转、分屏、刘海机型下菜单不出屏，insets 区不与控件重叠；
- 连续拖拽 60 秒无 relayout 抖动（`dumpsys gfxinfo` 无 jank 峰值）；
- 改配置后 800ms 内落盘，强杀进程重启后配置与窗口位置一致，`CmdListsCount` 不随帧增长。
## 关联
- 绘制宿主与 ImGui 接入 → [core/07 绘制-ESP与内置菜单](../core/07-绘制-ESP与内置菜单.md)
- 云控配置与悬浮窗控制面 → [launch/12 uinput与悬浮窗云控](../launch/12-uinput与悬浮窗云控.md)
- 触摸事件来源与注入 → [core/06 输入注入](../core/06-输入注入-内核触摸与uinput.md)
- 窗口与图层痕迹收敛 → [core/04 反检测与隐蔽工程](../core/04-反检测与隐蔽工程.md)
- 模板 → `templates/04-imgui-overlay`
