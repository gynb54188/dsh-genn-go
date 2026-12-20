# APatch 的 APM、KPM 与普通模块起点

## 按运行层选择交付物

| 需求 | 通常入口 | 首次验收 |
| --- | --- | --- |
| 开机后读写模块自身配置 | APM 包和 `service.sh` | 安装成功、启动留下固定标记、重跑可预期。 |
| 在管理器主动检查配置 | APM 的操作入口或内置 WebUI | 正常、未初始化和非法值状态分别显示。 |
| 在授权镜像验证系统文件叠加 | APM 与所选的活动挂载方案 | 同一目标视图比较变更前、启用后和恢复后。 |
| 维护已有内核级测试组件 | 按项目的 KPM 工程与 ABI 约束 | 确认代码来源和版本，记录内核、构建配置和恢复镜像。 |

APM 推进到设备测试时，从根级 `module.prop`、一个脚本和模块自己的状态文件起步。KPM 的目标在内核侧，开发记录需要单独说明资源所有权、并发、调用上下文、失败清理和模块版本。两类项目的回归条件分别来自用户态启动流程与目标内核。当前知识库的两个 ZIP 样例都属于普通模块路线。

[离线 APM 中文指南](../../../vendor/AndroidPatch/APatchDocs/docs/zh_CN/apm-guide.md) · [APatch 类型说明](../../../vendor/AndroidPatch/APatchDocs/docs/zh_CN/what-is-apatch.md) · [KPM 上游概念](https://apatch.dev/zh_CN/kpm-usage-guide.html) · [普通模块样例](../../../样例/Root模块/README.md)
