// ImGui 覆盖层骨架（进程内，hook eglSwapBuffers）
// 编译：链接 libEGL libGLESv3 libandroid + imgui 源码
// 依赖：ImGui 1.90+（backends: imgui_impl_opengl3, imgui_impl_android）
#include <EGL/egl.h>
#include <GLES3/gl3.h>
#include <android/log.h>
#include <android/native_window.h>   // fix: ANativeWindow_fromSurface / getWidth 需要它，原文未包含
#include <dlfcn.h>
#include <pthread.h>
#include <cstdio>
#include <cstring>

#include "imgui.h"
#include "imgui_impl_opengl3.h"
#include "imgui_impl_android.h"

#define TAG "kb-overlay"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)

static EGLBoolean (*orig_eglSwapBuffers)(EGLDisplay, EGLSurface) = nullptr;
static bool g_init = false;
static int g_w = 0, g_h = 0;
static bool g_menu_open = false;
static ANativeWindow *g_win = nullptr;   // fix: ImGui_ImplAndroid_Init 必须拿真实窗口，不能传 nullptr

// 由功能层填充
extern void draw_esp();
extern void draw_menu(bool *open);

static void save_gl_state(GLint *vp, GLint *sc, GLboolean *blend, GLboolean *depth, GLboolean *cull) {
    glGetIntegerv(GL_VIEWPORT, vp);
    glGetIntegerv(GL_SCISSOR_BOX, sc);
    glGetBooleanv(GL_BLEND, blend);
    glGetBooleanv(GL_DEPTH_TEST, depth);
    glGetBooleanv(GL_CULL_FACE, cull);
}
static void restore_gl_state(const GLint *vp, const GLint *sc, GLboolean blend, GLboolean depth, GLboolean cull) {
    glViewport(vp[0], vp[1], vp[2], vp[3]);
    glScissor(sc[0], sc[1], sc[2], sc[3]);
    if (blend) glEnable(GL_BLEND); else glDisable(GL_BLEND);
    if (depth) glEnable(GL_DEPTH_TEST); else glDisable(GL_DEPTH_TEST);
    if (cull)  glEnable(GL_CULL_FACE);  else glDisable(GL_CULL_FACE);
}

__attribute__((used))  // fix: 由 ShadowHook 在运行时取地址安装，静态分析看不到引用，抑制 unused-function 告警
static EGLBoolean hook_swap(EGLDisplay dpy, EGLSurface surf) {
    if (!orig_eglSwapBuffers) return EGL_TRUE;

    if (!g_init) {
        // 游戏上下文此时已 current
        eglQuerySurface(dpy, surf, EGL_WIDTH, &g_w);
        eglQuerySurface(dpy, surf, EGL_HEIGHT, &g_h);
        if (g_w > 0 && g_h > 0) {
            // fix: 原代码 ImGui_ImplAndroid_Init(nullptr)，而 ImGui_ImplAndroid_NewFrame()
            // 内部会 ANativeWindow_getWidth(g_Window)，空指针必崩。
            // 拿不到窗口时设 g_win=nullptr 并走下面的手动 DisplaySize 分支。
            if (g_win) {
                IMGUI_CHECKVERSION();
                ImGui::CreateContext();
                ImGuiIO &io = ImGui::GetIO();
                io.IniFilename = nullptr;          // 不落盘
                ImGui_ImplOpenGL3_Init("#version 300 es");
                ImGui_ImplAndroid_Init(g_win);     // 触控由外部喂入
                g_init = true;
                LOGI("imgui init %dx%d", g_w, g_h);
            } else {
                LOGI("no ANativeWindow, skip imgui init (%dx%d)", g_w, g_h);
            }
        }
    }

    if (g_init) {
        GLint vp[4], sc[4]; GLboolean bl, de, cu;
        save_gl_state(vp, sc, &bl, &de, &cu);

        ImGui_ImplOpenGL3_NewFrame();
        ImGui_ImplAndroid_NewFrame();          // fix: upstream 该函数无参，尺寸从 Init 存的窗口取
        ImGui::NewFrame();

        draw_esp();
        draw_menu(&g_menu_open);

        ImGui::Render();
        ImGui_ImplOpenGL3_RenderDrawData(ImGui::GetDrawData());

        restore_gl_state(vp, sc, bl, de, cu);
    }

    return orig_eglSwapBuffers(dpy, surf);
}

// 由 Java 侧 ANativeWindow_fromSurface 拿到的窗口，注入后手动塞进来
extern "C" __attribute__((visibility("default")))
void overlay_set_window(ANativeWindow *w) { g_win = w; }

__attribute__((constructor)) static void install() {
    void *h = dlopen("libEGL.so", RTLD_NOW);
    if (!h) return;
    orig_eglSwapBuffers = (EGLBoolean (*)(EGLDisplay, EGLSurface))dlsym(h, "eglSwapBuffers");
    // TODO: 用 ShadowHook / Dobby 把 eglSwapBuffers 指向 hook_swap
    // shadowhook_hook_sym_name("libEGL.so", "eglSwapBuffers", (void*)hook_swap, (void**)&orig_eglSwapBuffers);
    LOGI("overlay installed");
}
