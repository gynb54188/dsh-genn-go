# 04 启动形态：Zygisk 模块

> **适用版本**：Zygisk API v4/v5；Magisk 26+ / Zygisk Next；Android 10–16　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：已 root 且开启 Zygisk（Magisk 设置或 Zygisk Next）

## 原理

Zygisk 把模块 so 加载进 **Zygote**，在每个 app 进程 fork 出来后、`Application` 创建前给你一次执行机会。此时进程里有完整 ART、目标 so 尚未加载，是**双栈 hook 的最佳时机**：Java 层能改 `Application`，native 层能拦 `dlopen` 抓引擎 so。

## 1. 模块结构

```text
zygisk-cheat/
├─ module.prop
├─ customize.sh
├─ zygisk/
│  ├─ arm64-v8a.so        # 必须命名为 <abi>.so
│  └─ armeabi-v7a.so
└─ (可选) system/、webroot/
```

```properties
id=zygiskcheat
name=Zygisk Helper
version=1.0
versionCode=1
author=kb
description=zygisk module
```

## 2. 模块代码骨架

```cpp
#include <jni.h>
#include <sys/mman.h>
#include <unistd.h>
#include <fcntl.h>
#include <cstring>
#include <cstdio>
#include "zygisk.hpp"

using zygisk::Api;
using zygisk::AppSpecializeArgs;
using zygisk::ServerSpecializeArgs;

class CheatModule : public zygisk::ModuleBase {
public:
    void onLoad(Api *api, JNIEnv *env) override { api_ = api; env_ = env; }

    void preAppSpecialize(AppSpecializeArgs *args) override {
        const char *nice = env_->GetStringUTFChars(args->nice_name, nullptr);
        target_ = nice && strstr(nice, "com.xxx") != nullptr;
        env_->ReleaseStringUTFChars(args->nice_name, nice);
        if (!target_) { api_->setOption(zygisk::Option::DLCLOSE_MODULE_LIBRARY); return; }
        // 此处进程已 fork，ART 已初始化，目标 so 未加载
        api_->pltHookRegister(...);            // 可选：早期 PLT hook
    }

    void postAppSpecialize(const AppSpecializeArgs *) override {
        if (!target_) return;
        // 起一个线程做后续注入，避免阻塞 Zygote 派生流程
        pthread_t t; pthread_create(&t, nullptr, worker, this);
    }

    void preServerSpecialize(ServerSpecializeArgs *) override {}

private:
    Api *api_ = nullptr; JNIEnv *env_ = nullptr; bool target_ = false;
    static void *worker(void *self);
};

REGISTER_ZYGISK_MODULE(CheatModule)
```

| 回调 | 时机 | 能做什么 |
|---|---|---|
| `onLoad` | 模块加载时（Zygote 内） | 保存 `Api*`/`JNIEnv*`，注册 companion |
| `preAppSpecialize` | fork 后、`Application` 前 | 判定目标、注册 PLT hook、改 `args` |
| `postAppSpecialize` | `Application` 创建后 | 起线程、`System.loadLibrary` 自家 so |
| `preServerSpecialize` | system_server | 一般用不到 |

## 3. 关键细节

| 点 | 说明 |
|---|---|
| `DLCLOSE_MODULE_LIBRARY` | 非目标进程立刻卸载模块 so，**这是隐藏的关键**（否则每个 app 的 `maps` 里都有你） |
| companion 进程 | `api_->connectCompanion()` 拿一个 IPC fd，用于把配置/日志交给非注入进程，避免在目标进程里做 IO |
| `JNIEnv*` 生命周期 | `preAppSpecialize` 里可用；跨线程用 `api_->getModuleDir()` + `JavaVM::AttachCurrentThread` |
| 不要阻塞 | `postAppSpecialize` 里做重活会拖慢启动，反作弊能测到启动耗时异常 |
| API 版本 | v4 与 v5 的 `Api` 方法集有差异（如 `pltHookRegister` 的签名），按目标 Magisk 版本编译 |

## 4. 抓引擎 so

```cpp
// postAppSpecialize 起线程后，等 libil2cpp.so 加载完成
void *worker(void *) {
    void *h = nullptr;
    for (int i = 0; i < 600 && !h; i++) { h = dlopen("libil2cpp.so", RTLD_NOLOAD); usleep(50000); }
    if (!h) return nullptr;
    void *sym = dlsym(h, "il2cpp_domain_get");
    // 进入功能初始化
    return nullptr;
}
```

`RTLD_NOLOAD` 只查询不加载，避免自己把 so 拉起来导致时序错乱。

## 5. 打包与安装

```bash
# 编译（NDK，API 26+，16KB 对齐）
aarch64-linux-android26-clang++ -shared -fPIC -O2 -Wl,-z,max-page-size=16384 \
  -I zygisk/include -o zygisk/arm64-v8a.so module.cpp
zip -r zygisk-cheat.zip module.prop customize.sh zygisk/
adb push zygisk-cheat.zip /sdcard/
adb shell su -c 'magisk --install-module /sdcard/zygisk-cheat.zip'
```

`customize.sh` 里校验 Zygisk 是否可用：

```sh
[ -n "$(magisk --path)" ] || abort "! Magisk 环境缺失"
```

## 6. 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 模块 so 出现在所有 app | `maps` 扫描 | `DLCLOSE_MODULE_LIBRARY` |
| Zygisk 特征 | 检测 `zygisk` 相关符号/属性 | Zygisk Next + DenyList；或 SUSFS |
| 启动耗时 | 冷启动时间分布 | 重活移出 `postAppSpecialize` |
| companion 进程 | 陌生进程 | 复用系统进程名、退出即走 |
| 模块目录 | `/data/adb/modules` | 随机 id、元模块 |

## 验收

- 目标进程 `maps` 中出现自家 so，非目标进程**没有**；
- 能拿到 `il2cpp_domain_get` 地址并成功调用；
- 冷启动耗时增幅 < 50ms；
- 卸载模块后目标进程恢复正常。

## 关联

- 注入时序 → [core/03](../core/03-Hook与注入全链路.md) §1.2
- 隐藏 → [core/04](../core/04-反检测与隐蔽工程.md)
- ref → [Zygisk 与注入时序](../ref/芊羽Android知识库/专题/Root检测与对抗/04-Hook系统/05-Zygisk与注入时序.md)
