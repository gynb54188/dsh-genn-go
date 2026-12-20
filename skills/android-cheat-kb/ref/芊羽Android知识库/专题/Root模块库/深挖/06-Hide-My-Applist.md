# Hide My Applist（HMA）

<!-- freshness -->

> **适用版本**：Hide My Applist v3.8.3　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：旧包名 `com.tsng.hidemyapplist` 仅历史。

## 作用

LSPosed 模块，对目标应用过滤 `PackageManager` 查询结果，隐藏指定包的存在。

## 配置

| 概念 | 作用 |
| --- | --- |
| 模板 | 一组要隐藏（或保留）的应用 |
| 应用规则 | 把模板绑定到目标应用 |
| 模式 | 黑名单（隐藏列出项）／白名单（只显示列出项） |

步骤：

1. LSPosed 启用 HMA，作用域勾选目标应用 + HMA 自身。
2. 创建模板，加入管理器、Root 工具、LSPosed。
3. 在应用管理中绑定模板。
4. 强制停止目标应用并重启。

## 覆盖范围

| 查询 | 是否过滤 |
| --- | --- |
| `getInstalledPackages` | 是 |
| `getPackageInfo` | 是 |
| `queryIntentActivities` | 是 |
| `getPackagesForUid` | 部分 |
| `UsageStatsManager` | 否 |
| 通知历史 | 否 |

后两项是盲区。

## 生效前提

```text
Zygisk → LSPosed → HMA
```

任一环断掉即静默失效。最常见原因：目标应用同时在 DenyList 里。

## 验证

```sh
adb shell 'am force-stop com.example.target'
adb shell 'am start -n com.example.target/.MainActivity'
adb logcat -d -s Probe:V | grep "pkg\."
```

期望：`pkg.*` 全 false。

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 完全不生效 | 目标在 DenyList | 移出或改白名单 |
| 部分查询可见 | Hook 不全 | 更新版本 |
| 应用崩溃 | 过滤了依赖包 | 调整模板 |

## 边界

HMA 让「查询看不到」，不让「包不存在」。有 root 的检测方可直读 `/data/system/packages.xml`。

[返回模块库](../README.md) · [应用列表隐藏与 HMA](../../Root检测与对抗/02-规避手法/06-应用列表隐藏与HMA.md) · [隐藏应用列表](../../Root检测与对抗/11-隐藏Root/07-隐藏应用列表.md)
