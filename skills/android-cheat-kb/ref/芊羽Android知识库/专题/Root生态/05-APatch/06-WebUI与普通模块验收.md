# APatch WebUI 与 APM 的独立验收

APatch `11289` 的 Manager 有 WebUI 入口，并从模块 `webroot` 加载本地页面。APM 包的脚本和界面有不同的成功条件。先在归档上确认文件入口，再看目标版本管理器是否打开资源；只有在需要业务状态时才接宿主接口。

| 验收顺序 | 观察 |
| --- | --- |
| 归档扫描 | `module.prop` 位于根，`webroot/index.html` 和引用资源实际存在。 |
| 静态显示 | 本地资源可读，按钮能只依靠内置状态改变界面。 |
| 宿主版本 | 记 Manager 构建号、WebView 版本及目标应用的返回行为。 |
| 实际状态 | 业务接口输入输出通过固定样例测试，配置写入使用预期作用域。 |

一开始只装当前样例。进入页面后记录控制台第一个错误，之后检查脚本安装期日志。断网复测用来发现意外的 CDN、字体或资源链接。采用本身不写设备状态的 WebUI ZIP 作为对照，判定问题发生在资源装载还是业务桥接。

[版本对应的 Manager 源码](https://github.com/bmax121/APatch/blob/e5b8618de9679b98cdac2d8cc6778badf3371d4a/app/src/main/java/me/bmax/apatch/ui/WebUIActivity.kt) · [WebUI 压缩包样例](../../../样例/Root模块/README.md)
