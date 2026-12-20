# system_ext 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`system_ext` 自 Android 11 引入，用于放置「属于系统但由 OEM 维护」的模块。

## 作用

`system_ext` 是 `system` 的扩展：放 OEM 的私有系统模块与资源，使 OEM 不必改动 AOSP 的 `system` 镜像。它与 `system` 一起构成 SSI，可跨机型复用。

一句话：**`system` 是 AOSP 的，`system_ext` 是 OEM 在系统层的**。

## 内容与格式

| 路径 | 内容 |
| --- | --- |
| `/system_ext/app/` | OEM 系统应用 |
| `/system_ext/priv-app/` | OEM 特权应用 |
| `/system_ext/lib`、`lib64` | OEM 系统库 |
| `/system_ext/etc/` | 权限白名单、`init` 脚本、`sysconfig` |
| `/system_ext/framework/` | OEM 扩展框架（部分机型） |

```sh
adb shell 'ls /system_ext/priv-app'
adb shell 'ls /system_ext/etc/permissions | head'
adb shell 'mount | grep system_ext'
```

## 在启动链中的位置

与 `system` 同时挂载，`init` 会加载 `/system_ext/etc/init/*.rc`。特权应用的白名单在 `/system_ext/etc/permissions/`，影响 `priv-app` 能拿到的权限。

## 在验证链中的位置

`vbmeta` 用 `hashtree` 覆盖；部分机型由 `vbmeta_system` 单独覆盖。

| 情况 | 结果 |
| --- | --- |
| 原样 | `green` |
| 被改 | 校验失败或 `orange` |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 随系统更新 |
| `fastbootd` | 逻辑分区刷写 |

`system_ext` 通常与 `system` 同版本发布，单独替换会导致框架与 OEM 模块版本错配。

## 槽位与动态分区关系

位于 `super` 内，A/B 设备为 `system_ext_a`／`system_ext_b`。

```sh
adb shell 'ls -l /dev/block/mapper/ | grep system_ext'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 模块叠加 | 可 overlay 到 `/system_ext`，痕迹同 `system` |
| OEM 检测组件 | 部分厂商把风控组件放在这里 |
| 权限白名单 | 改这里可给应用提权（属高危操作） |

厂商的「设备安全」类应用常驻 `system_ext/priv-app`，持有普通应用拿不到的权限（读 `/proc`、查包列表、读属性）。这解释了为什么某些 OEM 机型的检测比原生 Android 严格。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/system_ext` 出现 overlay | 模块叠加痕迹 |
| 多出 OEM 应用 | 与同型号基线对比 |
| 权限白名单被改 | 对比 `/system_ext/etc/permissions/` |

```sh
adb shell 'cat /proc/self/mountinfo | grep system_ext'
adb shell 'ls /system_ext/priv-app > /sdcard/se.txt'
```

## 查看与取证命令

```sh
adb shell 'getprop ro.system_ext.build.fingerprint'
adb shell 'ls -la /system_ext/etc/permissions/'
adb shell 'dumpsys package | grep -c system_ext'
```

第一个属性给出 `system_ext` 的构建指纹，与 `ro.build.fingerprint` 对照可判断是否同批次。

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| OEM 功能失效 | `system_ext` 版本错配 | 刷回官方 |
| 权限异常 | 白名单被改 | 同上 |
| 开机服务缺失 | `init` 脚本缺失 | 同上 |

## 与 system 的边界

| 判断依据 | 归属 |
| --- | --- |
| AOSP 定义的路径 | `system` |
| OEM 新增的系统级应用与资源 | `system_ext` |
| 产品线差异（同 OEM 不同机型） | `product` |

三者混用的后果是 OTA 冲突：同一文件出现在两个分区会让构建系统报错。因此 OEM 必须严格分层。

[AOSP 分区：system_ext](https://source.android.com/docs/core/architecture/partitions) · [共享系统镜像](https://source.android.com/docs/core/architecture/partitions#system-ext) · [下一篇：product](09-product.md)
