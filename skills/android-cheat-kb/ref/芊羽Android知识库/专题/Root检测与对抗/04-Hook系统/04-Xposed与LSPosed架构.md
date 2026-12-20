# Xposed 与 LSPosed 架构

<!-- freshness -->

> **适用版本**：LSPosed v1.9.2 / libxposed API 现行接口　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：传统 Xposed 替换 `app_process` 的方式仅历史

## 传统 Xposed 的注入方式

Xposed 不修改 APK，而是在 Zygote 启动时替换 `app_process`：

```text
init 启动 zygote
    │
    ▼
app_process（被替换为 Xposed 版本）
    │
    ├─ 加载 XposedBridge.jar
    ├─ 初始化 Hook 框架
    └─ 启动 Zygote
         │
         ▼
    fork 出的每个应用进程都带 Hook 能力
```

| 组件 | 作用 |
| --- | --- |
| `app_process` | Zygote 的宿主可执行文件 |
| `XposedBridge.jar` | Java 侧框架，提供 `hookMethod` |
| `libxposed` native 库 | 改 `ArtMethod` 的实现 |
| `XposedInstaller` | 模块管理与作用域配置 |

## 模块入口

模块是一个普通 APK，声明入口类：

```java
public class MyModule implements IXposedHookLoadPackage {
    @Override
    public void handleLoadPackage(LoadPackageParam lpparam) {
        if (!lpparam.packageName.equals("com.example.target")) return;

        XposedHelpers.findAndHookMethod(
            "com.example.target.Checker",
            lpparam.classLoader,
            "isRooted",
            new XC_MethodHook() {
                @Override protected void beforeHookedMethod(MethodHookParam param) {
                    param.setResult(false);
                }
            }
        );
    }
}
```

配套文件：

| 文件 | 作用 |
| --- | --- |
| `AndroidManifest.xml` | 声明 `xposedmodule`、`xposeddescription` 等 meta-data |
| `assets/xposed_init` | 列出入口类名（传统方式） |
| `META-INF/xposed/module.prop` | 新式元数据 |
| `META-INF/xposed/scope.list` | 声明作用域 |

本知识库的 [LSPosed 作用域样例](../../../样例/LSPosed作用域/README.md) 提供了完整的模块、目标与对照应用源码，可直接编译验证。

## LSPosed 的差异

LSPosed 基于 Zygisk（或 Riru）实现注入，不再替换 `app_process`。

| 项 | 传统 Xposed | LSPosed |
| --- | --- | --- |
| 注入点 | `app_process` | Zygisk（Zygote 内 native） |
| 作用域 | 全局或按包 | 按包精确配置 |
| 模块 API | `de.robv.android.xposed` | 兼容旧 API + `io.github.libxposed` |
| 多用户／多开 | 支持有限 | 支持较好 |
| 隐藏 | 无 | 有隐藏选项 |

## 新式 API

`libxposed` 提供新的模块接口，不再依赖 `XposedBridge` 的静态方法：

```java
public class MyModule extends XposedModule {
    @Override
    protected void onPackageLoaded(@NonNull PackageLoadedParam param) {
        if (!param.getPackageName().equals("com.example.target")) return;

        param.hook(param.getMethod("com.example.target.Checker", "isRooted"))
             .intercept(chain -> false);
    }
}
```

| 概念 | 旧 API | 新 API |
| --- | --- | --- |
| 入口 | `IXposedHookLoadPackage` | `XposedModule.onPackageLoaded` |
| Hook | `XposedHelpers.findAndHookMethod` | `param.hook(...)` |
| 拦截 | `MethodHookParam.setResult` | `chain.intercept(...)` |
| 作用域 | `xposed_init` + 配置 | `scope.list` + 运行时声明 |

接口定义见本地导入的 [XposedInterface.java](../../../vendor/libxposed/api/api/src/main/java/io/github/libxposed/api/XposedInterface.java)。

## 加载顺序

```text
1. Zygote 启动，Zygisk 加载 LSPosed 的 native 模块
2. 应用进程 fork
3. LSPosed 读取该包的作用域配置
4. 若在作用域内，加载模块 APK 的 dex
5. 调用模块入口（handleLoadPackage 或 onPackageLoaded）
6. 模块安装 Hook
7. 应用代码开始执行
```

第 5 步之前，应用的 `Application.onCreate` 还没跑。因此模块可以在应用初始化前完成 Hook——这是 Xposed 系方案相对 Frida 的优势。

## 作用域

作用域决定「哪些应用会被注入」。配置过宽会拖慢系统，配置过窄则 Hook 不生效。

```sh
# 查看 LSPosed 配置（需 root）
adb shell 'su -c "ls /data/adb/lspd/config"'
adb shell 'su -c "cat /data/adb/lspd/config/modules_config.db" 2>/dev/null | head'
```

配置存在 SQLite 数据库里。修改后需重启目标应用。

## 常见问题

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 模块不生效 | 作用域未勾选目标应用 | 在管理器里勾选并重启应用 |
| 应用崩溃 | Hook 了不存在的方法 | 检查方法签名与类加载器 |
| 只有部分功能生效 | 目标有多个进程 | 每个进程都要在作用域内 |
| 模块列表为空 | 模块未声明元数据 | 检查 `META-INF/xposed/` |
| 开机卡住 | 模块在 `system_server` 里出错 | 关闭该作用域 |

第五项是严重故障：Hook `system_server` 出错会导致系统无法启动。调试时先只在自有应用上启用。

## 与检测的关系

| 痕迹 | 位置 |
| --- | --- |
| `XposedBridge` 类 | 类加载器 |
| `libxposed` 映射 | `/proc/self/maps` |
| `/data/adb/lspd` | 文件系统 |
| 栈帧含 `de.robv.android.xposed` | 调用栈 |

消除方式见 [Hook 框架自身隐藏](../02-规避手法/08-Hook框架自身隐藏.md)。

[LSPosed](https://github.com/LSPosed/LSPosed) · [libxposed API](https://github.com/libxposed/api) · [Xposed 模块开发](https://api.xposed.info/) · [下一篇：Zygisk 与注入时序](05-Zygisk与注入时序.md)
