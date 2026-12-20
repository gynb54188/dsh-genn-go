# /etc

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`/etc` 自 Android 早期即为指向 `/system/etc` 的符号链接，不是分区。

## 作用

`/etc` 是最容易被误解的路径：**它没有独立分区，也不是独立目录，而是一个符号链接**。

```text
/etc → /system/etc
```

这样做的原因是兼容传统 Linux 习惯：工具与脚本按 `/etc/xxx.conf` 查找配置，而 Android 把系统配置放在 `system` 分区里。

## 内容与格式

`/etc` 解析后即 `/system/etc`，典型内容：

| 路径 | 内容 |
| --- | --- |
| `/system/etc/init` | `init` 的 `.rc` 脚本 |
| `/system/etc/permissions` | 权限白名单 XML |
| `/system/etc/sysconfig` | 系统特性配置 |
| `/system/etc/security` | 证书、`cacerts` |
| `/system/etc/fonts.xml` | 字体配置 |
| `/system/etc/hosts` | 主机名映射 |
| `/system/etc/apns-conf.xml` | APN 配置 |

注意：`/vendor/etc`、`/odm/etc`、`/product/etc`、`/system_ext/etc` 是**各自分区内的真实目录**，不是 `/etc` 的子目录。`/etc` 只指向 `system` 的那一份。

## 在启动链中的位置

`init` 在第一阶段通过 `symlink` 指令创建 `/etc` 链接，早于任何服务启动。

## 在验证链中的位置

解析后落在 `system` 分区，因此受 `hashtree` 覆盖。

## 谁写入、谁更新

只读（跟随 `system`）。

## 槽位与动态分区关系

随 `system` 逻辑分区。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 改 `/etc/hosts` | 需改 `system`，破坏 verity；或用模块 overlay |
| `/etc` 链接被改 | 异常（正常不应改） |
| 模块叠加 `/system/etc` | Systemless 生效路径之一 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/etc` 不是符号链接 | 异常 |
| `/etc` 指向非 `/system/etc` | 异常 |
| `/system/etc` 被 overlay | 模块生效 |

## 查看与取证命令

```sh
adb shell 'ls -ld /etc'
adb shell 'readlink -f /etc'
adb shell 'ls /etc | head'
adb shell 'ls /vendor/etc | head'
```

## 故障表现与恢复

| 现象 | 原因 |
| --- | --- |
| 找不到配置 | 链接断开 |
| 改了不生效 | 改的是 `/system/etc` 的 overlay 视图外的副本 |

## 五个 etc 的区别

| 路径 | 所属 | 是否链接 |
| --- | --- | --- |
| `/etc` | → `/system/etc` | 是 |
| `/system/etc` | `system` 分区 | 否 |
| `/system_ext/etc` | `system_ext` 分区 | 否 |
| `/vendor/etc` | `vendor` 分区 | 否 |
| `/odm/etc` | `odm` 分区 | 否 |
| `/product/etc` | `product` 分区 | 否 |

排查「配置到底在哪」时，按上表逐个查，不要只看 `/etc`。

[system-as-root](https://source.android.com/docs/core/architecture/partitions/system-as-root) · [init 语言](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) · [下一篇：proc 与 sys](08-proc与sys.md)
