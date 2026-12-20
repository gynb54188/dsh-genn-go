# Java 层 ART 方法 Hook

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

## ArtMethod 的关键字段

ART 用一个结构体描述每个 Java 方法。Hook 的核心是改它的入口指针。

| 字段 | 作用 |
| --- | --- |
| `declaring_class_` | 所属类 |
| `access_flags_` | 访问标志（含 `kAccNative`） |
| `dex_method_index_` | DEX 中的方法索引 |
| `method_index_` | 类内方法索引 |
| `ptr_sized_fields_.entry_point_from_quick_compiled_code_` | **快速编译代码入口** |
| `ptr_sized_fields_.data_` | 附加数据（native 方法存函数指针） |

不同 Android 版本的布局不同，字段偏移必须按版本确认。常见做法是在 native 侧用偏移常量表：

```c
// 示例：按 Android 版本选择偏移，实际值需按目标版本核对
static size_t entry_offset(int sdk) {
    if (sdk >= 30) return 0x18;   // 示意值
    if (sdk >= 26) return 0x20;
    return 0x28;
}
```

**不要照抄偏移。** 正确做法是在目标系统上验证：用两个已知方法比对结构体内存，找出入口字段的位置。

## 两种 Hook 路径

| 路径 | 做法 | 适用 |
| --- | --- | --- |
| 改入口 | 把 `entry_point` 指向自己的函数 | 普通 Java 方法 |
| 改 native 指针 | 把 `data_` 指向自己的函数 | `native` 方法 |

普通方法被调用时，ART 跳到 `entry_point` 执行。把它改成自己的函数，就完成了 Hook。函数签名需与 ART 的调用约定一致：

```c
// quick 编译代码的入口签名（示意）
extern "C" void hook_entry(art::Thread *self, art::ArtMethod *method,
                           uint32_t *args, uint32_t args_size);
```

参数布局由 ART 的 quick 调用约定决定，跨版本差异大。工程上更常见的做法是用现成框架（Xposed、Dobby、ShadowHook）而不是手写。

## native 方法

`native` 方法的 `data_` 存函数指针，`entry_point` 指向通用跳板。替换 `data_` 即可：

```c
void **slot = reinterpret_cast<void **>(
    reinterpret_cast<uint8_t *>(method) + data_offset);
void *original = *slot;
*slot = reinterpret_cast<void *>(my_impl);
```

`RegisterNatives` 会重写 `data_`。若目标在运行时调用它，Hook 会被覆盖。对策是在 `RegisterNatives` 返回后再 Hook，或 Hook 掉 `RegisterNatives` 本身。

## Xposed 的方式

传统 Xposed 不直接改 `ArtMethod`，而是在方法上挂一个「被 Hook」标记，让 ART 在调用时走 `XposedBridge` 的通用入口。

```java
XposedHelpers.findAndHookMethod(
    "com.example.target.Checker", loader, "isRooted",
    new XC_MethodHook() {
        @Override protected void beforeHookedMethod(MethodHookParam param) {
            param.setResult(false);
        }
    }
);
```

| 机制 | 说明 |
| --- | --- |
| `hookMethodNative` | native 方法，把目标方法标记为已 Hook |
| `XposedBridge.handleHookedMethod` | 通用分发入口 |
| `MethodHookParam` | 承载参数、返回值、异常 |

优点：不用管 ART 内部布局，跨版本由框架处理。缺点：留下 `XposedBridge` 痕迹，见 [Hook 与注入痕迹](../01-检测面/08-Hook与注入痕迹.md)。

## 自建最小示例

用 JNI 在自有测试应用里改一个方法：

```java
public class Target {
    public static boolean isRooted() { return true; }
}
```

```cpp
#include <jni.h>
#include <android/log.h>

static jmethodID g_method = nullptr;

extern "C" JNIEXPORT void JNICALL
Java_com_example_hook_Hooker_install(JNIEnv *env, jclass, jobject method) {
    g_method = env->FromReflectedMethod(method);
    // 1. 计算 ArtMethod 地址
    // 2. 备份 entry_point
    // 3. 写入 hook 入口
}
```

完整实现需要 ART 头文件与版本适配。教学目的下建议先用 Dobby 一类库验证思路：

```cpp
#include "dobby.h"

static bool (*orig_isRooted)() = nullptr;

static bool fake_isRooted() { return false; }

void install() {
    void *addr = reinterpret_cast<void *>(...);  // 目标函数地址
    DobbyHook(addr, reinterpret_cast<void *>(fake_isRooted),
              reinterpret_cast<void **>(&orig_isRooted));
}
```

## 内联与 AOT 的坑

| 情况 | 表现 | 处理 |
| --- | --- | --- |
| 方法被内联 | 改入口无效 | 改调用点或关闭优化 |
| 方法已 AOT 编译 | 入口指向编译代码 | 改入口仍有效，但需清 `jit` 缓存 |
| 方法在 `bootclasspath` | 注入时机太晚 | 在 Zygote 阶段注入 |
| 方法被多次 Hook | 调用链混乱 | 记录原始入口，按栈还原 |

第二项要展开：AOT 编译后，`entry_point` 指向编译产物。改成自己的函数仍能拦截，但原函数需要手动调用备份入口。若忘了保存备份，就无法调用原实现。

## 验证

```java
// 1. 返回值
Log.d("Hook", "isRooted=" + Target.isRooted());   // 期望 false

// 2. 调用计数
Log.d("Hook", "hits=" + counter);

// 3. 栈帧
new Throwable().printStackTrace();                 // 看是否经过 hook 入口
```

## 稳定性建议

| 建议 | 原因 |
| --- | --- |
| 用框架而非手写偏移 | 版本适配由框架维护 |
| 保存原入口 | 需要调用原实现时必须 |
| 记录 Android 版本 | 偏移随版本变化 |
| 处理多进程 | 每个进程需独立注入 |
| 避免 Hook 高频方法 | 性能与死锁风险 |

最后一项：Hook `String.equals` 一类高频方法会让应用卡死。诊断时优先 Hook 业务方法。

[ART 方法调用](https://source.android.com/docs/core/runtime/art-method) · [JNI 规范](https://docs.oracle.com/en/java/javase/21/docs/specs/jni/) · [下一篇：Native 层 Inline 与 PLT-GOT](03-Native层Inline与PLT-GOT.md)
