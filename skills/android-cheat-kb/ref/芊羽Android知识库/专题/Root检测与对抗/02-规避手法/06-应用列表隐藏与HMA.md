# 应用列表隐藏与 HMA

<!-- freshness -->

> **适用版本**：Hide My Applist v3.8.3 / LSPosed v1.9.2　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：旧包名 `com.tsng.hidemyapplist` 仅历史

## 问题

包列表不走挂载视图，也不走属性。它由 `PackageManagerService` 统一提供，任何应用查询都拿到同一份数据。因此 DenyList 与命名空间隔离对它无效。

要隐藏「某个包存在」这一事实，只能拦截查询本身。

## HMA 的工作方式

`Hide My Applist` 是一个 LSPosed 模块，对目标应用 Hook `PackageManager` 的查询方法，按配置过滤结果。

```text
目标应用调用 getInstalledPackages()
    │
    ▼
HMA 的 Hook 拦截
    │
    ├─ 读取该应用对应的模板（白名单／黑名单）
    ├─ 从结果中移除匹配项
    └─ 返回过滤后的列表
```

配置结构：

| 概念 | 作用 |
| --- | --- |
| 模板 | 一组「要隐藏的应用」或「要保留的应用」 |
| 应用规则 | 把模板绑定到某个目标应用 |
| 生效模式 | 白名单（只显示列出的）／黑名单（隐藏列出的） |

## 配置步骤

1. 在 LSPosed 中启用 HMA，作用域勾选目标应用与 HMA 自身。
2. 打开 HMA，创建模板，把管理器、Root 工具、LSPosed 等加入「隐藏列表」。
3. 在「应用管理」中为目标应用选择该模板。
4. 强制停止目标应用并重启。

```sh
adb shell 'am force-stop com.example.target'
adb shell 'am start -n com.example.target/.MainActivity'
```

第 4 步不能省。`PackageManager` 的结果会被缓存，不重启进程看不到变化。

## 覆盖的查询面

HMA 需要 Hook 的入口不止一个。下表是检测方常用的查询面与 HMA 的处理情况：

| 查询 | 是否被过滤 | 说明 |
| --- | --- | --- |
| `getInstalledPackages` | 是 | 主要入口 |
| `getInstalledApplications` | 是 | 同上 |
| `getPackageInfo` | 是 | 单包查询需单独处理 |
| `getApplicationInfo` | 是 | 同上 |
| `queryIntentActivities` | 是 | 启动入口探测 |
| `resolveActivity` | 是 | 同上 |
| `getPackagesForUid` | 部分 | 依赖实现版本 |
| `getInstalledModules` | 否 | 模块化应用，少用 |
| `UsageStatsManager.queryUsageStats` | 否 | 侧信道 |
| `NotificationListenerService` | 否 | 侧信道 |

后两项是 HMA 的盲区。检测方若用「某应用最近是否运行过」判断，HMA 无法拦截。

## 其他隐藏路径

| 手段 | 效果 | 代价 |
| --- | --- | --- |
| `pm hide <pkg>` | 对当前用户隐藏包 | 需 shell／root，且管理器也打不开 |
| 工作资料隔离 | 主用户看不到工作资料内的应用 | 需设备管理员，配置复杂 |
| 多用户 | 同上 | 切换用户，体验差 |
| 冻结（`pm disable`） | 包仍在列表，但不可用 | 检测方仍能看到包名 |
| 卸载管理器改用 CLI | 无包可查 | 失去图形界面 |

`pm hide` 的实际效果：

```sh
adb shell 'su -c "pm hide com.topjohnwu.magisk"'
adb shell 'pm list packages | grep magisk'      # 空
adb shell 'su -c "pm unhide com.topjohnwu.magisk"'
```

`pm hide` 对 `getInstalledPackages` 有效，但 `pm list packages -u` 仍可能列出。它适合「隐藏第三方工具」，不适合隐藏管理器自身——隐藏后就无法用图形界面授权了。

## 检测方的反制

| 反制 | 原理 | HMA 是否可挡 |
| --- | --- | --- |
| 多入口交叉 | 同时用 `getPackageInfo` 与 `getInstalledPackages` | 需两边都 Hook 正确 |
| 签名遍历 | 遍历所有包算签名哈希 | 包被过滤则看不到 |
| UID 反查 | 用已知 UID 调 `getPackagesForUid` | 部分版本可挡 |
| 侧信道 | 使用统计、通知历史、无障碍列表 | 挡不住 |
| 直接读 `/data/system/packages.xml` | 需 root 或系统权限 | 挡不住 |
| Binder 直连 | 绕过 Java API 直接调 `IPackageManager` | 取决于 Hook 层级 |

最后两项说明：HMA 是 Java 层方案，遇到 native 侧或 Binder 直连的检测会失效。这类检测在 [包名签名与权限面](../01-检测面/05-包名签名与权限面.md) 的「多路探测」一节已列出。

## 复测

```sh
# 目标应用内的检测基线输出
adb logcat -c
adb shell 'am force-stop com.example.target; am start -n com.example.target/.MainActivity'
adb logcat -d -s Probe:V | grep -E "pkg\.|signature"
```

期望：所有 `pkg.*` 信号为 `false`。

再用 shell 侧交叉验证 HMA 没有把系统搞坏：

```sh
adb shell 'pm list packages | wc -l'
adb shell 'pm list packages | grep -c google'
```

数量应与配置前一致（HMA 只影响目标应用进程，不影响 shell）。

## 与 DenyList 的配合

两者作用面不重叠，可以同时启用：

| 判据 | DenyList | HMA |
| --- | --- | --- |
| 文件路径 | 消除 | 无关 |
| 挂载表 | 消除 | 无关 |
| 包列表 | 无关 | 消除 |
| 属性 | 部分 | 无关 |

注意作用域顺序：HMA 依赖 LSPosed，LSPosed 依赖 Zygisk。若目标应用同时在 DenyList 里，Zygisk 注入被排除，HMA 就不会生效。这是「配了 HMA 却没效果」的首要原因。

处理：把目标应用从 DenyList 移出，改用 Shamiko 白名单模式，或让 HMA 与 DenyList 作用于不同应用。

## 记录格式

| 项 | 值 |
| --- | --- |
| HMA 版本 | [版本号] |
| LSPosed 版本 | [版本号] |
| 目标应用 | [包名 + 版本] |
| 模板内容 | [隐藏的包名清单] |
| 生效模式 | 白名单／黑名单 |
| 复测结果 | `pkg.*` 全 false，`usage.*` 仍可见 |

最后一项要如实记录。把「挡不住的」写清楚，比声称「全部隐藏」有用。

[Hide My Applist](https://github.com/Dr-TSNG/Hide-My-Applist) · [Android 包可见性](https://developer.android.com/training/package-visibility) · [下一篇：内核级隐藏与SUSFS](07-内核级隐藏与SUSFS.md)
