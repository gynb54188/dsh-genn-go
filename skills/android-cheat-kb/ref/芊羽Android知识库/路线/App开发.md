# Android App 开发路线

从应用仓库确认 `minSdk`、`targetSdk`、`compileSdk`、Gradle Wrapper、AGP、Kotlin、Compose 和要构建的变体。迁移现有工程时，把已验证的构建和测试结果当作基线。新项目从主要用户路径和最低支持版本确定架构与测试范围。参考 [Android App 架构](https://developer.android.com/topic/architecture) 和 [本地架构示例](../vendor/android/nowinandroid/docs/ArchitectureLearningJourney.md)。

| 任务 | 查阅 | 交付证据 |
| --- | --- | --- |
| 确定 UI、状态与数据流 | [App 专题 A01–A05](../00-总索引.md#app) · [本地架构示例](../vendor/android/nowinandroid/docs/ArchitectureLearningJourney.md) | 指出状态的所有者、数据读写层和导航边界，测试返回或重建后的屏幕状态。 |
| 组织模块、构建和迁移 | [本地模块化指南](../vendor/android/nowinandroid/docs/ModularizationLearningJourney.md) · [AGP 9 迁移](../vendor/android/skills/build-system/agp/agp-9-upgrade/SKILL.md) · [固定版本源码](https://github.com/android/nowinandroid/tree/2982e63cb691ad49cd009aab43dc206fee6699c2) | 先验证 Wrapper、JDK 和 AGP 组合，再构建指定模块的目标变体。 |
| 设计测试与 CI | [本地测试配置](../vendor/android/skills/testing/testing-setup/SKILL.md) · [构建专题 A06–A10](../00-总索引.md#build) | 运行 JVM 测试和指定设备上的 UI 测试，保存测试报告与设备 API。 |
| 处理 Compose 重组或掉帧 | [本地 Compose 性能指南](../vendor/android/skills/jetpack-compose/jetpack-compose-performance/SKILL.md) · [性能排查](<ADB与性能排查.md#perfetto>) | 先用 trace 定位慢路径，再修改该路径并用同一操作复测。 |
| 实现数据迁移与后台工作 | [数据专题 A11–A15](../00-总索引.md#data) | 测试数据库迁移、URI 授权撤销或后台任务的重复投递，按项目选取适用项。 |

在 Windows 工程根目录可用 `./gradlew.bat tasks --all` 获取真实任务名。使用项目已定义的变体与设备测试任务。若任务、许可证或工具链配置有冲突，记录实际命令、退出状态和报错的第一处原因。参考 [Android 构建文档](https://developer.android.com/build) 和 [Gradle 命令行](https://docs.gradle.org/current/userguide/command_line_interface.html)。

[返回首页](../README.md)
