// Zygisk 模块骨架
// 编译（NDK，API 26+，16KB 对齐）：
//   aarch64-linux-android26-clang++ -shared -fPIC -O2 \
//     -Wl,-z,max-page-size=16384 -I zygisk/include \
//     -o zygisk/arm64-v8a.so module.cpp
// 依赖：Zygisk API 头文件（zygisk.hpp），需与目标 Magisk/Zygisk Next 版本匹配
#include <jni.h>
#include <pthread.h>
#include <unistd.h>
#include <dlfcn.h>
#include <cstring>
#include <cstdio>
#include "zygisk.hpp"

using zygisk::Api;
using zygisk::AppSpecializeArgs;
using zygisk::ServerSpecializeArgs;

static const char *kTARGET = "com.example.game";   // TODO: 目标包名

class CheatModule : public zygisk::ModuleBase {
public:
    void onLoad(Api *api, JNIEnv *env) override {
        api_ = api;
        env_ = env;
    }

    void preAppSpecialize(AppSpecializeArgs *args) override {
        const char *name = env_->GetStringUTFChars(args->nice_name, nullptr);
        is_target_ = name && strstr(name, kTARGET) != nullptr;
        if (name) env_->ReleaseStringUTFChars(args->nice_name, name);

        if (!is_target_) {
            // 非目标进程：立刻卸载模块 so，避免出现在每个 app 的 maps 里
            api_->setOption(zygisk::Option::DLCLOSE_MODULE_LIBRARY);
            return;
        }
        // 目标进程：此时 ART 已初始化，目标 so 尚未加载
    }

    void postAppSpecialize(const AppSpecializeArgs *) override {
        if (!is_target_) return;
        // 重活放到独立线程，避免拖慢启动（启动耗时可被反作弊测量）
        pthread_t t;
        pthread_create(&t, nullptr, &CheatModule::worker_entry, this);
        pthread_detach(t);
    }

    void preServerSpecialize(ServerSpecializeArgs *) override {}

private:
    static void *worker_entry(void *self) {
        static_cast<CheatModule *>(self)->worker();
        return nullptr;
    }

    void worker() {
        // 等目标引擎 so 加载完成（RTLD_NOLOAD 只查询不加载）
        void *h = nullptr;
        for (int i = 0; i < 600 && !h; i++) {
            h = dlopen("libil2cpp.so", RTLD_NOLOAD);
            if (!h) usleep(50 * 1000);
        }
        if (!h) return;

        void *sym = dlsym(h, "il2cpp_domain_get");
        if (!sym) return;

        // TODO: 初始化功能（内存读写、ESP、自瞄）
        // 注意：这里不在主线程，操作 ART/GL 需自行切换或加锁
    }

    Api *api_ = nullptr;
    JNIEnv *env_ = nullptr;
    bool is_target_ = false;
};

REGISTER_ZYGISK_MODULE(CheatModule)
