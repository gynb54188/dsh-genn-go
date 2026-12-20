# LSPosed Legacy 与 Modern Xposed API

## 从实际 APK 判断 API 代际

| 项目 | Legacy | Modern API 102 基线 |
| --- | --- | --- |
| Java 入口 | `assets/xposed_init` | `META-INF/xposed/java_init.list` |
| 配置 | 旧版识别字段与管理器作用域 | APK Manifest 展示元数据，`META-INF/xposed/module.prop` 声明 API 范围。 |
| 首选检查 | APK 是否含入口及框架需要的识别材料 | `minApiVersion`、`targetApiVersion`、入口类和运行时支持。 |
| 范围确认 | Manager 选择后复测目标进程 | 对照 `scope.list`、`staticScope` 与目标进程实际回调。 |

旧模块升级时先对照现有实现和测试，再迁移到已确认支持目标 API 的框架。API 102 的 Maven 坐标是 `io.github.libxposed:api:102.0.0`，作为 `compileOnly` 依赖。入口继承 `XposedModule`，按 SDK 的事件生命周期划分首次初始化与应用包就绪。API 102 源码的 `package-info.java` 同时描述了作用域、多进程、异常传播和热重载条件。固定基准仍须对照运行时能力。

[libxposed API README](../../../vendor/libxposed/api/README.md) · [API 102 接口说明](../../../vendor/libxposed/api/api/src/main/java/io/github/libxposed/api/package-info.java) · [官方现代模块样例](https://github.com/libxposed/example/tree/b94ee7e5f53d7039d38446b61605d6fa2a393c8f)

## 最小回归

先查询编译时坐标与管理器显示的 API 范围，再检查发布构建的实际 APK。目标进程冷启动后，记录是否发生一次所需回调。R8 如重命名入口类，要以归档中仍可解析的入口名作为验收依据。记录禁用和改变作用域后的第二次冷启动结果。
