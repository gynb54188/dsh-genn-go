# userdata 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：FBE 自 Android 10 起为默认；`/data/adb` 为 Magisk／KernelSU／APatch 共用工作区。

## 作用

`userdata` 装所有用户数据：应用、应用数据、媒体文件、系统数据库、属性持久化，以及 **Root 框架的工作区 `/data/adb`**。

它是唯一在正常使用中可写的大分区，也是 Root 痕迹最集中的地方。

## 内容与格式

f2fs 或 ext4，FBE 加密，挂载到 `/data`：

| 路径 | 内容 |
| --- | --- |
| `/data/data/<包名>` | 应用私有数据（实际指向 `/data/user/0/<包名>`） |
| `/data/user/0/` | 用户 0 的应用数据 |
| `/data/media/0/` | 内部存储（映射为 `/sdcard`） |
| `/data/system/` | 系统数据库（`packages.xml`、`appops.xml`） |
| `/data/property/` | `persist.*` 属性持久化 |
| `/data/adb/` | **Root 框架工作区** |
| `/data/local/tmp/` | shell 可写的临时目录 |
| `/data/misc/` | 各子系统数据（Wi-Fi、蓝牙、keystore） |

```sh
adb shell 'df -h /data'
adb shell 'ls -la /data/adb'
adb shell 'ls /data/local/tmp'
```

## 在启动链中的位置

`init` 在 `post-fs-data` 阶段挂载 `/data`（需先解密）。Magisk 的模块脚本从此时开始执行。

```text
init → 挂载 /data（FBE 解锁后）
     → post-fs-data 阶段：Magisk 执行 /data/adb/post-fs-data.d/*
     → 启动系统服务
     → late_start service 阶段：执行 /data/adb/service.d/*
```

这个时序是模块开发的基础，见 [启动脚本与时序](../../Root生态/01-Magisk模块/02-启动脚本与时序.md)。

## 在验证链中的位置

**不在** AVB 覆盖范围。这是设计使然：用户数据每天都在变，不可能被签名。

因此 `userdata` 里的任何东西都不影响 `verifiedbootstate`——但它可以被检测方直接读取。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 系统与应用 | 正常运行 |
| OTA | 保留不动 |
| 恢复出厂 | 清除 |
| `fastboot -w` | 清除 |
| root | 任意写入 |

## 槽位与动态分区关系

独立分区，不分槽，不在 `super` 内。

## 与 Root 的关系

`/data/adb` 是核心：

| 子目录 | 归属 | 内容 |
| --- | --- | --- |
| `/data/adb/magisk/` | Magisk | 二进制、`stub.apk`、配置 |
| `/data/adb/modules/` | Magisk | 模块目录 |
| `/data/adb/post-fs-data.d/` | Magisk | 早期脚本 |
| `/data/adb/service.d/` | Magisk | 晚期脚本 |
| `/data/adb/ksu/` | KernelSU | 管理器数据、模块 |
| `/data/adb/ap/` | APatch | 同上 |
| `/data/adb/lspd/` | LSPosed | 配置数据库 |

```sh
adb shell 'su -c "ls -la /data/adb"'
adb shell 'su -c "ls /data/adb/modules"'
```

**关键性质**：`/data/adb` 在 `userdata` 里，所以：
- 恢复出厂会清除它（Root 消失）
- OTA 不会动它（Root 保留）
- 备份 `userdata` 等于备份了 Root 状态

## 检测信号

| 判据 | 命令 | 权重 |
| --- | --- | --- |
| `/data/adb` 存在 | `ls /data/adb` | 高 |
| `/data/adb/modules` 非空 | `ls` | 高 |
| `/data/local/tmp` 有 `su`／`frida` | `ls` | 中 |
| `/data/system/packages.xml` 有异常包 | 需 root | 中 |

第一条是最强的单点判据：**正常设备没有 `/data/adb` 这个目录**。它由 Magisk 创建，KernelSU 与 APatch 沿用。

## 查看与取证命令

```sh
adb shell 'ls -ld /data/adb 2>&1'
adb shell 'su -c "du -sh /data/adb/* 2>/dev/null"'
adb shell 'ls -la /data/local/tmp'
adb shell 'df -h /data'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 开机后 Root 消失 | `/data/adb` 被清 | 重装框架 |
| 模块不生效 | `/data/adb/modules` 权限错 | 修正权限或重装 |
| 存储空间不足 | `userdata` 满 | 清理 |
| 加密失败 | 与 `metadata` 不匹配 | 格式化（数据丢失） |

## 与隐藏的关系

`/data/adb` 无法通过改属性隐藏，只能：

| 手段 | 效果 |
| --- | --- |
| 挂载命名空间隔离 | 目标进程看不到（DenyList 的做法） |
| 内核级路径隐藏 | 所有非授权进程看不到（SUSFS） |
| 改名 | 不可行（框架自依赖） |

见 [挂载命名空间隔离](../02-规避手法/03-挂载命名空间隔离.md) 与 [内核级隐藏与SUSFS](../02-规避手法/07-内核级隐藏与SUSFS.md)。

[AOSP 数据存储](https://developer.android.com/training/data-storage) · [FBE](https://source.android.com/docs/security/features/encryption/file-based) · [下一篇：APEX](25-APEX.md)
