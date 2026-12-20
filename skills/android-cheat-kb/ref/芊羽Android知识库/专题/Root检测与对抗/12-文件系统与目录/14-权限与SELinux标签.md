# 权限与 SELinux 标签

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：SELinux 自 Android 4.3 引入，Android 5 起强制。

## 作用

Android 的访问控制是两层：**模式位（DAC）+ SELinux（MAC）**。只看权限位会漏判，因为 SELinux 可能拒绝一切。

## 内容与格式

模式位常见取值：

| 路径 | 典型模式 | 属主 |
| --- | --- | --- |
| `/data` | `drwxrwx--x` | `system:system` |
| `/data/data` | `drwxrwx--x` | `system:system` |
| `/data/local/tmp` | `drwxrwx--x` | `shell:shell` |
| `/data/adb` | `drwx------` | `root:root` |
| `/system` | `drwxr-xr-x` | `root:root` |
| `/sdcard` | 链接 | — |

SELinux 上下文格式：`u:object_r:<类型>:s0[:categories]`

| 类型 | 用于 |
| --- | --- |
| `system_file` | `/system` 下文件 |
| `vendor_file` | `/vendor` 下文件 |
| `apk_data_file` | `/data/app` |
| `app_data_file` | 应用私有数据 |
| `magisk_file` | Magisk 文件（第三方策略） |
| `su_exec` | `su` 可执行文件 |
| `shell_data_file` | `/data/local/tmp` |

## 在启动链中的位置

`init` 在挂载后按 `file_contexts` 设置标签；策略在 `init` 早期加载。

## 在验证链中的位置

无关。

## 谁写入、谁更新

`init` + `restorecon`；策略来自 `system`／`vendor` 的 `sepolicy`。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 现象 | 说明 |
| --- | --- |
| 文件标签为 `magisk_file` | Magisk 痕迹 |
| 进程域为 `u:r:magisk:s0` | Magisk 进程 |
| `getenforce` 为 `Permissive` | 策略未强制 |
| `avc: denied` 日志 | 权限被拒 |

## 检测信号

| 判据 | 强度 |
| --- | --- |
| `ls -Z` 出现非标准类型 | 高 |
| `getenforce` 非 `Enforcing` | 高 |
| `avc` 日志含框架类型 | 高 |

## 查看与取证命令

```sh
adb shell 'ls -lZ /data/adb 2>&1'
adb shell 'ls -lZ /system/bin/su 2>&1'
adb shell 'getenforce'
adb shell 'cat /proc/self/attr/current'
adb shell 'dmesg | grep avc | tail -5'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 文件存在但读不到 | SELinux 拒绝 | 查 `avc` 日志 |
| 写入失败 `EACCES` | 模式位或标签 | `chmod`／`restorecon` |
| 应用无法启动 | 标签错误 | `restorecon -R` |

## 两层的判读顺序

```text
1. 文件存在吗？        → stat
2. 模式位允许吗？      → ls -l
3. SELinux 允许吗？    → ls -Z + avc 日志
4. 挂载视图里有吗？    → mountinfo
```

四步依次排查，才能定位「明明存在却读不到」的真实原因。多数误判发生在第 4 步被忽略。

[AOSP SELinux](https://source.android.com/docs/security/features/selinux) · [应用沙箱](https://source.android.com/docs/security/app-sandbox) · [下一篇：取证命令总表](15-取证命令总表.md)
