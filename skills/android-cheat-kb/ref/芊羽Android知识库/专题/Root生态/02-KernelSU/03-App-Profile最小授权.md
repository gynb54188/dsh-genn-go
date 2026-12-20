# KernelSU App Profile 最小授权与审计

## 为一个实际动作授权

需求描述应指明调用者、要读取或更新的资源和完成后返回的内容。为测试应用创建独立 Profile，记录 UID、GID、补充组、capabilities 及 SELinux 域。每一项都按工程需求核对，某项权限的删减需要有失败路径和最小修正证据。生产授权从应用自身的正负样例得出。

| 样本 | 过程 | 期望 |
| --- | --- | --- |
| 已授权测试应用 | 执行唯一需要的读操作 | 返回固定测试标记，日志记录调用方。 |
| 同一应用的其它动作 | 请求工程未登记的资源 | 访问被拒绝，具备明确错误。 |
| 独立普通测试应用 | 请求受控模块资源 | 访问被拒绝，现有授权规则无变化。 |
| 撤销测试应用授权 | 重启该测试进程后重复读操作 | 授权配置和实际访问结果同步变更。 |

审核不同组件是否共享身份或继承授权。如果 Profile 能切换到已有高权限身份，优先修改授权模型，再加负向覆盖来证明边界。所有权限实验使用独立测试应用和专用于实验的固定路径。应用发布前还要检查工作资料夹或多用户场景带来的 UID 与数据隔离差异。

[KernelSU App Profile](https://kernelsu.org/zh_CN/guide/app-profile.html#root-profile) · [Linux capabilities](https://man7.org/linux/man-pages/man7/capabilities.7.html) · [Android 应用沙箱](https://source.android.com/docs/security/app-sandbox)
