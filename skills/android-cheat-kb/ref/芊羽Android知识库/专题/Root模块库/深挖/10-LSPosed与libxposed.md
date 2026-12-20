# LSPosed 与 libxposed

<!-- freshness -->

> **适用版本**：LSPosed v1.9.2 / libxposed API 102.0.0　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：传统 Xposed 的 `app_process` 替换方式仅历史。

## 作用

LSPosed 是 Xposed 系的现行实现：基于 Zygisk 注入，按包配置作用域。`libxposed` 是其现代模块接口。

## 架构

```text
Zygisk → LSPosed native → 加载模块 dex → 调用模块入口 → 安装 Hook
```

| 组件 | 作用 |
| --- | --- |
| `lspd` | 框架服务 |
| `/data/adb/lspd` | 配置数据库 |
| `META-INF/xposed/` | 模块元数据 |
| `scope.list` | 作用域声明 |

## 两套 API

| 项 | 旧 API | 新 API |
| --- | --- | --- |
| 入口 | `IXposedHookLoadPackage` | `XposedModule.onPackageLoaded` |
| Hook | `XposedHelpers.findAndHookMethod` | `param.hook(...)` |
| 拦截 | `MethodHookParam.setResult` | `chain.intercept(...)` |

新 API 定义见本地导入的 [XposedInterface.java](../../../vendor/libxposed/api/api/src/main/java/io/github/libxposed/api/XposedInterface.java)。

## 作用域

配置过宽拖慢系统，过窄不生效。多进程应用需逐进程勾选。

```sh
adb shell 'su -c "ls /data/adb/lspd/config"'
```

## 检测面

| 痕迹 | 位置 |
| --- | --- |
| `libxposed` 映射 | `maps` |
| `/data/adb/lspd` | 文件 |
| 栈帧含 `xposed` | 调用栈 |
| 类加载器 | 运行时 |

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 模块不生效 | 作用域未勾选 | 勾选并重启应用 |
| 应用崩溃 | Hook 了不存在的方法 | 检查签名 |
| 开机卡住 | 在 `system_server` 出错 | 关闭该作用域 |

[返回模块库](../README.md) · [Xposed 与 LSPosed 架构](../../Root检测与对抗/04-Hook系统/04-Xposed与LSPosed架构.md) · [libxposed API](https://github.com/libxposed/api)
