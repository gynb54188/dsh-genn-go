# 07 绘制：ESP 与内置菜单

> **适用版本**：Android 8.0–16；OpenGL ES 3.x；ImGui 1.90+；16KB 页设备　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：注入权（进程内绘制）或 `SYSTEM_ALERT_WINDOW`（覆盖层）

## 原理

ESP 只是"在游戏的帧上再画一遍"。两条路：**进程内 hook 交换链**（`eglSwapBuffers`，复用游戏已 current 的 GL 上下文，画面与游戏同帧提交）和**外部覆盖层**（悬浮窗 / `SurfaceControl`，独立上下文，需要坐标同步）。前者跟手，后者免注入。

## 1. 进程内绘制

### 1.1 拦帧

```c
#include <EGL/egl.h>
static EGLBoolean (*orig_eglSwapBuffers)(EGLDisplay, EGLSurface);
static EGLBoolean my_eglSwapBuffers(EGLDisplay d, EGLSurface s) {
    draw_overlay(d, s);                  /* 交换前画，画进同一帧 */
    return orig_eglSwapBuffers(d, s);
}
```

可行性边界（决定这套方案成不成立）：
- **只对本进程有效**：hook 的是本进程 `libEGL.so` 的调用点，别的 App 不受影响，也不会把画面盖到别人上面。
- **只覆盖 GL 渲染路径**：走 Vulkan（`vkQueuePresentKHR`）或直接用 `SurfaceControl`/`dequeueBuffer` 上屏的游戏，`eglSwapBuffers` 根本不会被调用，此路不通，要改 hook 对应的 present 函数。
- **必须在首次交换前装上**：GOT/PLT hook 对"已经解析过并缓存了函数指针"的调用无效；inline hook 无此限制但要求目标页可写（需 `mprotect`）。
- 只在**渲染线程**被调用；`draw_overlay` 里申请的资源要保证只在该线程创建/使用，否则 GL 上下文不匹配。
<!-- fix: 原文只说"GOT 或 inline hook 均可"，未交代只对 GL 路径且必须早于首次解析生效——这是该方案最常见的失败原因 -->

### 1.2 GL 状态保存与恢复

```c
GLint vp[4], sc[4]; GLboolean bl, de, cu;
glGetIntegerv(GL_VIEWPORT, vp); glGetIntegerv(GL_SCISSOR_BOX, sc);
glGetBooleanv(GL_BLEND, &bl); glGetBooleanv(GL_DEPTH_TEST, &de); glGetBooleanv(GL_CULL_FACE, &cu);
/* ... 绘制 ... */
glViewport(vp[0], vp[1], vp[2], vp[3]);
glScissor(sc[0], sc[1], sc[2], sc[3]);
if (bl) glEnable(GL_BLEND); else glDisable(GL_BLEND);
```

以上只是最低限度。真正会让游戏画面错乱的是**没有接管的隐藏状态**：`GL_SCISSOR_TEST` 的开关、当前 program、绑定中的 VAO/VBO、`glActiveTexture` 与纹理绑定、`GL_FRAMEBUFFER` 绑定。ImGui 的 GL3 后端会改其中大部分，漏还原就花屏或深度全错。稳妥做法：进入时 `glIsEnabled(GL_SCISSOR_TEST)` 一并记下，退出时连 program/VAO/纹理单元一起还原；或干脆把绘制塞进独立 FBO 最后再 copy，不碰游戏状态。
<!-- fix: 原文只列 5 个状态，未覆盖 scissor 开关、program、VAO、纹理单元、FBO 绑定，而 ImGui 后端会改这些，这正是"深度测试异常/画面错乱"的真实来源 -->


### 1.3 ImGui 接入

```c
ImGui::CreateContext();
ImGuiIO &io = ImGui::GetIO();
io.IniFilename = nullptr;                       /* 不落盘，避免留下配置文件 */
ImGui_ImplOpenGL3_Init("#version 300 es");
ImGui_ImplAndroid_Init(native_window);          /* 必须传真实 ANativeWindow*，见下 */

/* 每帧 */
ImGui_ImplOpenGL3_NewFrame();
ImGui_ImplAndroid_NewFrame();                   /* 无参，尺寸从 Init 存的窗口取 */
ImGui::NewFrame();
draw_esp(); draw_menu(&open);
ImGui::Render();
ImGui_ImplOpenGL3_RenderDrawData(ImGui::GetDrawData());
```

后端函数签名按 upstream `backends/imgui_impl_android.*` 与 `imgui_impl_opengl3.*`：
- `bool ImGui_ImplAndroid_Init(ANativeWindow*)` / `void ImGui_ImplAndroid_NewFrame(void)` / `void ImGui_ImplAndroid_Shutdown(void)`
- `int32_t ImGui_ImplAndroid_HandleInputEvent(const AInputEvent*)`——**确实存在**，返回 1 表示已消费
- `bool ImGui_ImplOpenGL3_Init(const char* glsl_version)` / `ImGui_ImplOpenGL3_NewFrame()` / `ImGui_ImplOpenGL3_RenderDrawData(ImDrawData*)`

两个坑：
1. `ImGui_ImplAndroid_NewFrame()` 内部用 `ANativeWindow_getWidth/Height(g_Window)` 取尺寸，`Init(nullptr)` 之后调它必然空指针崩溃；要传真实窗口（`ANativeWindow_fromSurface(env, surface)` 拿到，用完 `ANativeWindow_release`）。拿不到窗口时，就别用 Android 后端：自己设 `io.DisplaySize = ImVec2(w, h)`、`io.DeltaTime`，触控走 `io.AddMousePosEvent/AddMouseButtonEvent`。
2. 输入事件必须在**同一帧的 `ImGui::NewFrame()` 之前**喂进 `HandleInputEvent`，否则丢一帧。
<!-- fix: 原文写 ImGui_ImplAndroid_NewFrame(w, h)，upstream 该函数无参；且 ImGui_ImplAndroid_Init(nullptr) 会在下一帧解引用空窗口。HandleInputEvent 经核对属 upstream 正式 API，非某分支私有 -->
> **待实测**：目标游戏是否存在 Surface 重建（切后台/横竖屏）导致 `ANativeWindow*` 失效；重建后需重新 `Init` 并重建 ImGui 的 GL 资源，否则黑屏或崩溃。

完整骨架见 `templates/04-imgui-overlay/overlay.cpp`。

### 1.4 中文字体

```c
ImFontConfig cfg;
cfg.SizePixels = 18.0f * dpi_scale;             /* dpi_scale = densityDpi / 160 */
cfg.FontDataOwnedByAtlas = false;               /* 字体在 .rodata，别让 ImGui 去 free */
ImFont *f = io.Fonts->AddFontFromMemoryTTF((void *)noto_data, (int)noto_size,
                                           cfg.SizePixels, &cfg,
                                           io.Fonts->GetGlyphRangesChineseFull());
```

签名：`ImFont* AddFontFromMemoryTTF(void* font_data, int font_data_size, float font_size, const ImFontConfig* font_cfg = nullptr, const ImWchar* glyph_ranges = nullptr)`。`font_data` 是 `void*` 非 `const`，静态数组要强转；`font_data_size` 是 `int`。`FontDataOwnedByAtlas` 默认 true，会把传进去的指针 `free()` 掉——字体打包进 so 时那是只读段地址，必崩，所以必须置 false。
<!-- fix: 原文漏了 FontDataOwnedByAtlas=false，按默认值会在构建字体图集时 free() 只读段地址直接崩溃 -->

字体打包进 so（`objcopy` 成 `.o` 或用 `xxd -i`），避免落地字体文件。

## 2. 世界坐标 → 屏幕坐标

```c
int world_to_screen(const float m[16], float x, float y, float z,
                    int sw, int sh, float *ox, float *oy) {
    float cx = m[0]*x + m[4]*y + m[8]*z  + m[12];
    float cy = m[1]*x + m[5]*y + m[9]*z  + m[13];
    float cw = m[3]*x + m[7]*y + m[11]*z + m[15];
    if (cw < 0.001f) return 0;                  /* 相机背后 / 近平面外 */
    *ox = (sw * 0.5f) * (1.0f + cx / cw);
    *oy = (sh * 0.5f) * (1.0f - cy / cw);
    return 1;
}
```

**上面这段是列主序（column-major）**：元素 `(row, col)` 存在 `m[col*4 + row]`，所以"第 0 行"是 `m[0], m[4], m[8], m[12]`，平移分量落在 `m[12..14]`。OpenGL / GLM / Unity 的 `Matrix4x4` 都是这个布局，可直接用。若拿到的是行主序矩阵（UE `FMatrix`、部分自研引擎，`m[row*4+col]`，平移在 `m[3], m[7], m[11]`），上面的取法就变成了转置，必须先转置或改成 `m[0],m[1],m[2],m[3]` 的取法。
<!-- fix: 原文正文写"按行主序（m[row*4+col]）书写"，与代码实际取法（m[0],m[4],m[8],m[12] 取第 0 行）矛盾——代码是列主序。照原文理解去套行主序矩阵会得到转置结果 -->

判定方法：取三个已知点（角色脚下、正前方 10 米、屏幕正中），分别用两种取法算一遍，与实际像素比对；错的那种表现为框左右镜像或上下颠倒。

性能：只对**屏幕内 + 距离内**实体做 W2S；实体 > 200 时按距离排序取前 64。

| 元素 | 数据 | 画法 |
|---|---|---|
| 方框 | 坐标 + 碰撞体高度 | 头/脚两点投影成矩形 |
| 骨骼 | 骨骼矩阵/Transform 数组 | 关节连线 |
| 血条 | hp/maxHp | 框左侧竖条 |
| 名字/距离 | 名字表 + 相机距离 | 文本 |
| 可见性 | 射线/遮挡结果 | 可见白、不可见灰 |
| 朝向 | yaw | 框上三角 |
| 雷达 | 世界 XZ → 小地图圆 | 圆内散点 |

性能：只对**屏幕内 + 距离内**实体做 W2S；实体 > 200 时按距离排序取前 64。

## 4. 触控拦截（内置菜单前提）

```c
int consumed = menu_visible && point_in_menu(x, y);
if (consumed) { ImGui_ImplAndroid_HandleInputEvent(e); return 1; }   /* 1 = 已消费 */
```

`ImGui_ImplAndroid_HandleInputEvent` 的参数是 `const AInputEvent*`（native 输入队列拿到的对象），**不是** Java 的 `MotionEvent`；从 Java 侧拿到的是 `MotionEvent`，要么在 native 层用 `AInputQueue` 的事件，要么自己按坐标调 `io.AddMousePosEvent/AddMouseButtonEvent`。并且它必须在同一帧 `ImGui::NewFrame()` 之前调用。
<!-- fix: 原文未说明参数类型是 AInputEvent 而非 MotionEvent，Java hook 场景照抄会编译/运行失败；并补上"NewFrame 之前"的时序约束 -->

Java 等价：`dispatchTouchEvent` 返回 `true` 且 `setResult(false)`（[06 输入注入](06-输入注入-内核触摸与uinput.md) §4）。

## 5. 外部覆盖层

```java
WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
    MATCH_PARENT, MATCH_PARENT,
    Build.VERSION.SDK_INT >= 26 ? TYPE_APPLICATION_OVERLAY : TYPE_PHONE,
    FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE | FLAG_LAYOUT_IN_SCREEN,
    PixelFormat.TRANSLUCENT);
```

`TYPE_APPLICATION_OVERLAY`（API 26 起）需要 `SYSTEM_ALERT_WINDOW`，低版本才退回 `TYPE_PHONE`；`>= 26` 的分支写对了。但 `FLAG_NOT_TOUCHABLE` 与"内置菜单"是互斥的：该 flag 让窗口完全不收触摸，菜单点不动。纯 ESP 显示用它（触摸穿透给游戏）；要可点菜单就去掉它，并把窗口收缩到菜单区域或设 `FLAG_NOT_TOUCH_MODAL` + 触摸区域，否则整屏吞掉游戏触摸。
<!-- fix: 原文把 FLAG_NOT_TOUCHABLE 和可交互菜单并列，二者互斥；补 TYPE_APPLICATION_OVERLAY 的权限前提与触摸区域处理 -->

| 约束 | 说明 |
|---|---|
| 只能覆盖自家窗口之上 | 覆盖别的应用需授权，部分 ROM 直接隐藏 |
| 坐标要跨进程传 | 游戏进程算完经 ashmem/Binder 传给覆盖层 |
| 帧不同步 | 快速转视角会"框飘" |
| 可检测 | `dumpsys window` 可见 |

## 6. 直装场景

so 由 `Application.attachBaseContext` 或 `DT_NEEDED` 加载（[launch/06](../launch/06-直装-改so改APK.md)）。注意 16KB 对齐、GL 上下文创建后再起绘制线程、so 会出现在 `maps`（[04 反检测](04-反检测与隐蔽工程.md) §2）。

## 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 额外 GL 调用 | 帧时间抖动、`glGetError` | 合并 draw call，控制在 30 个以内 |
| 帧率下降 | 平均帧时间 | 低帧率时降级为只画框 |
| `eglSwapBuffers` 被改 | 比对函数首字节 | 硬件断点替代（[05](05-内核模块与硬件断点.md) §5） |
| 覆盖层窗口 | `dumpsys window` | 走进程内绘制 |
| 截图比对 | 服务端收画面 | 渲染风格贴近原生 |

## 验收

- 60fps 下全量 ESP 帧时间增幅 < 2ms；
- 关闭菜单后 `glGetError()==0` 且画面无残留；
- 快速转视角方框贴合，偏移 < 3px；
- 中文菜单文字正常（无方块）。

## 关联

- 数据来源 → [08 自瞄](08-自瞄-陀螺仪Hook与弹道.md)、[features/A-信息类](../features/A-信息类.md)
- 直装 → [launch/06](../launch/06-直装-改so改APK.md)
- 模板 → `templates/04-imgui-overlay`
