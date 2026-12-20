# Magisk 模块开发路线

详细章节见 [Magisk 模块卷](<../专题/Root生态/01-Magisk模块/README.md>)，动手验证见 [生命周期样例](<../样例/Root模块/README.md>)。

记录机型、Android API、ROM 构建、ABI、Magisk 版本和设备恢复入口。定位是否需要安装期配置、早期启动、开机后服务或用户主动触发。先从空模块的元数据、日志与状态标记走通生命周期，然后逐项加入项目所需功能。参考 [固定版本开发指南](../vendor/topjohnwu/Magisk/docs/guides.md#magisk-modules)。

<a id="boot-scripts"></a>

## 脚本阶段

| 文件 | 阶段 | 开发检查点 |
| --- | --- | --- |
| `customize.sh` | 安装期 | 核对预期安装输入，再生成模块自己的配置。安装环境和开机环境分别记录。 |
| `post-fs-data.sh` | 早期启动，阻塞此阶段，在普通模块挂载之前 | 只安排有早期时序依赖的短操作，记录耗时与退出状态。 |
| `service.sh` | late_start service，非阻塞 | 常规后台工作从此阶段开始。依赖 Android 启动完成的任务要有明确就绪条件和等待上限。 |
| `action.sh` | 用户在 Magisk App 点击模块操作按钮 | 测试重复点击的状态变化、日志与可见返回。 |
| `uninstall.sh` | 模块移除时 | 验证释放模块自身创建的资源，并记录重启后的状态。 |

同一条 Shell 命令可能在主机 PowerShell、设备 Shell 和 Magisk BusyBox `ash` 解析出不同结果。脚本用 LF 换行，在目标 Magisk 版本验证命令解析和退出状态。参考 [BusyBox 执行环境](../vendor/topjohnwu/Magisk/docs/guides.md#busybox) 和 [启动脚本约定](../vendor/topjohnwu/Magisk/docs/guides.md#boot-scripts)。

## 生命周期验收

1. 安装时核对 `module.prop` 的 `id`、版本和 ZIP 布局，留存安装日志和 ZIP 哈希。参考 [安装器](../vendor/topjohnwu/Magisk/docs/guides.md#magisk-module-installer)。
2. 在已授权测试机重启，记录普通模块的早期和晚期日志、执行时间与返回值。对比 [Magisk 启动流程](../vendor/topjohnwu/Magisk/docs/details.md#magisk-booting-process)。
3. 从 Magisk App 禁用，重启并检查计划停掉的行为。随后测试卸载，验证模块资源和状态。参考 [状态文件约定](../vendor/topjohnwu/Magisk/docs/guides.md#magisk-modules)。
4. 出现启动问题时遵循测试机上预先核对的恢复流程。记录恢复方式与启动结果。定位脚本出错先看 [Magisk 工具说明](../vendor/topjohnwu/Magisk/docs/tools.md)。

[Root、Shell 与 ADB 基础 C02、C11、C12](../00-总索引.md#core) · [返回首页](../README.md)
