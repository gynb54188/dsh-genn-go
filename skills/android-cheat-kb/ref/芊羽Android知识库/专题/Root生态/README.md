# Root 生态开发与排错

以 Magisk 模块、KernelSU、LSPosed、模块 WebUI、APatch 和 Magisk Alpha 为六个主卷。每卷包含六篇中文正文。跨框架卷提供开发接口矩阵及复测办法。

先读取项目的实际 ROM、内核、管理器或 Xposed 运行时版本，再选择对应文章。发行版本和真机结果按各自的验收记录核对。Alpha 默认指 Magisk Alpha。

| 卷 | 内容 |
| --- | --- |
| [Magisk 模块](<01-Magisk模块/README.md>) | 模块结构、启动阶段、Systemless 挂载、BusyBox、Zygisk、升级数据 |
| [KernelSU](<02-KernelSU/README.md>) | GKI／LKM、内核与管理器版本、元模块、最小授权、配置和挂载取证 |
| [LSPosed](<03-LSPosed/README.md>) | 作用域、Legacy／Modern API、APK 构建和自有应用对照实验 |
| [WebUI](<04-WebUI/README.md>) | 模块页面资源、前端契约、KernelSU／APatch／WebUI X 宿主差异和白屏诊断 |
| [APatch](<05-APatch/README.md>) | APM／KPM、认证迁移、元模块、启动异常恢复和 WebUI |
| [Magisk Alpha](<06-Alpha/README.md>) | 公开发行渠道、构建识别、授权回归、签名证据和跨渠道测试 |
| [跨框架开发与回归](<07-跨框架/README.md>) | 接口矩阵、正反用例、故障证据和设备记录模板 |

## 可复现样例

- [普通模块与 WebUI](../../样例/Root模块/README.md) 提供两个可解压的模块 ZIP、完整源文件、Shell 和 Chromium 检查。
- [LSPosed 作用域](../../样例/LSPosed作用域/README.md) 提供模块、目标 App 与对照 App 的源码和签名过的测试 APK。
- [回归用例](07-跨框架/02-回归用例.md) 给出从主机验收到设备测试的条件和期望。

[验收记录](../../VERIFICATION.txt) · [固定版本上游原文](../../vendor/README.md) · [知识库首页](../../README.md)
