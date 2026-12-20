# system 与 system_ext

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：Android 10 起 `system` 挂载为 `/`（system-as-root），同时以 `/system` 可见。

## 作用

`/system` 是 Android 框架的根：`framework.jar`、系统应用、`/system/bin` 工具链。`/system_ext` 是 OEM 在系统层的扩展。

## 内容与格式

`/system` 典型结构：

| 路径 | 内容 |
| --- | --- |
| `/system/bin` | toybox、`sh`、`app_process`、`linker64` |
| `/system/lib`、`/system/lib64` | 系统共享库 |
| `/system/framework` | `framework.jar`、`services.jar` |
| `/system/app` | 普通系统应用 |
| `/system/priv-app` | 特权系统应用 |
| `/system/etc` | 配置、权限白名单、`init` 脚本 |
| `/system/apex` | 预装 APEX 包 |
| `/system/build.prop` | 构建属性 |
| `/system/xbin` | 旧版附加二进制目录（多数已废弃） |

`/system_ext` 典型结构：

| 路径 | 内容 |
| --- | --- |
| `/system_ext/app`、`/system_ext/priv-app` | OEM 系统应用 |
| `/system_ext/lib`、`lib64` | OEM 库 |
| `/system_ext/etc/permissions` | 权限白名单 |
| `/system_ext/etc/init` | OEM `init` 脚本 |

文件系统：Android 13+ 多为 EROFS，旧机型 ext4；挂载为只读。

## 在启动链中的位置

`init` 第一阶段挂载（system-as-root 时挂到 `/`），随后创建 `/etc`、`/bin` 符号链接。

## 在验证链中的位置

由 `vbmeta` 的 `hashtree` 描述符覆盖，`dm-verity` 读取时校验。

## 谁写入、谁更新

只读。更新走 OTA 或 `fastbootd`（逻辑分区）。

## 槽位与动态分区关系

位于 `super` 内，A/B 设备为 `system_a`／`system_b`。

## 与 Root 的关系

| 路径 | 说明 |
| --- | --- |
| `/system/bin/su` | 传统方案痕迹 |
| `/system/app/Superuser.apk` | 旧方案痕迹 |
| `/system/etc/init/*.rc` | 可被模块 overlay 影响 |
| `/system` 出现 overlay | Systemless 模块生效 |

## 检测信号

| 判据 | 命令 | 权重 |
| --- | --- | --- |
| `/system` 被 overlay | `grep " /system " /proc/self/mountinfo` | 高 |
| `/system/bin/su` 存在 | `ls` | 高 |
| `/system` 与 `/` 设备号不同 | `stat` 对比 | 中高 |

## 查看与取证命令

```sh
adb shell 'ls -la /system | head -20'
adb shell 'ls /system/priv-app | head'
adb shell 'mount | grep -E " /system | /system_ext "'
adb shell 'df -h /system'
```

## 故障表现与恢复

| 现象 | 原因 |
| --- | --- |
| 系统应用崩溃 | 框架文件损坏 |
| `verity` I/O 错误 | 分区被改 |
| `/system_ext` 缺失 | 挂载失败或机型无该分区 |

[system-as-root](https://source.android.com/docs/core/architecture/partitions/system-as-root) · [分区总览](https://source.android.com/docs/core/architecture/partitions) · [下一篇：vendor、odm 与 product](03-vendor与odm与product.md)
