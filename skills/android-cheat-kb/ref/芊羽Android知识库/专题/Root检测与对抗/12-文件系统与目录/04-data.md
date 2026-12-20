# /data

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：FBE 自 Android 10 起默认；`/data/adb` 为第三方框架创建。

## 作用

`/data` 是用户数据分区（`userdata`）的挂载点，也是唯一在正常使用中可写的大目录。应用数据、系统数据库、媒体文件、Root 框架工作区都在这里。

## 内容与格式

| 路径 | 内容 | 权限（典型） |
| --- | --- | --- |
| `/data/app` | 已安装 APK（按包名哈希分目录） | `rwxr-x--x` system |
| `/data/data` | → `/data/user/0`（符号链接） | — |
| `/data/user/0/<包名>` | 应用私有数据（凭证加密） | 应用 uid |
| `/data/user_de/0/<包名>` | 设备加密存储（Direct Boot 可用） | 应用 uid |
| `/data/media/0` | 内部存储的实际存放位置 | `media_rw` |
| `/data/system` | 系统数据库（`packages.xml`、`appops.xml`） | system |
| `/data/misc` | 各子系统数据（Wi-Fi、蓝牙、keystore） | 各异 |
| `/data/local/tmp` | shell 可写临时目录 | `shell:shell` |
| `/data/dalvik-cache` | ART 编译产物 | system |
| `/data/tombstones` | native 崩溃转储 | system |
| `/data/anr` | ANR trace | system |
| `/data/property` | `persist.*` 属性持久化 | system |
| `/data/apex/active` | 更新安装的 APEX | system |
| `/data/vendor` | vendor 侧数据 | vendor |
| `/data/drm`、`/data/mediadrm` | DRM 数据 | — |
| `/data/ota`、`/data/ota_package` | OTA 状态与包 | system |
| `/data/backup` | 备份临时区 | — |
| `/data/adb` | **第三方框架工作区**（非 AOSP） | root |

## 在启动链中的位置

`init` 在 `post-fs-data` 阶段挂载 `/data`（需 FBE 解锁）。Magisk 的模块脚本从此时开始执行。

## 在验证链中的位置

**不在** AVB 覆盖范围。用户数据每天都在变，不可能签名。

## 谁写入、谁更新

| 写入方 | 范围 |
| --- | --- |
| 应用 | 自己的 `/data/user/*/<包名>` |
| 系统服务 | `/data/system`、`/data/misc` |
| `shell` | `/data/local/tmp` |
| root | 全部 |

## 槽位与动态分区关系

独立分区，不分槽。

## 与 Root 的关系

`/data/adb` 是核心：

| 子目录 | 归属 |
| --- | --- |
| `/data/adb/magisk` | Magisk |
| `/data/adb/modules` | Magisk 模块 |
| `/data/adb/post-fs-data.d` | 早期脚本 |
| `/data/adb/service.d` | 晚期脚本 |
| `/data/adb/ksu` | KernelSU |
| `/data/adb/ap` | APatch |
| `/data/adb/lspd` | LSPosed |

**关键性质**：它在 `userdata` 里，所以恢复出厂会清除它，OTA 不会动它。

## 检测信号

| 判据 | 权重 |
| --- | --- |
| `/data/adb` 存在 | 高（正常设备没有） |
| `/data/local/tmp` 有 `su`／`frida` | 中 |
| `/data/system/packages.xml` 有异常包 | 中（需 root 读） |
| `/data` 权限异常 | 中 |

## 查看与取证命令

```sh
adb shell 'ls -la /data'
adb shell 'ls -ld /data/adb 2>&1'
adb shell 'ls -la /data/local/tmp'
adb shell 'df -h /data'
adb shell 'du -sh /data/* 2>/dev/null | sort -h | tail'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `/data` 不可写 | FBE 未解锁 | 解锁后重试 |
| 应用数据丢失 | 清除数据 | 备份恢复 |
| 空间不足 | 缓存堆积 | 清理 |

## 与 `/sdcard` 的区别

`/data/media/0` 是实际存储，`/sdcard` 是它的 FUSE 视图。见 [sdcard 与 storage](05-sdcard与storage.md)。

[Android 数据存储](https://developer.android.com/training/data-storage) · [FBE](https://source.android.com/docs/security/features/encryption/file-based) · [下一篇：sdcard 与 storage](05-sdcard与storage.md)
