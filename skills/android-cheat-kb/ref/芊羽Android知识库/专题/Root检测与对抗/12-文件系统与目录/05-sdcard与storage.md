# /sdcard 与 /storage

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：Android 11 起 FUSE 取代 sdcardfs 成为默认；分区存储强制。

## 作用

`/sdcard` 不是分区，也不是真实目录，而是一串符号链接 + FUSE 挂载，最终指向 `/data/media/0`。

## 内容与格式

链接链：

```text
/sdcard
  → /storage/self/primary
    → /storage/emulated/0
      → /mnt/user/0/primary          （FUSE 挂载点）
        → /data/media/0              （实际存储）
```

| 路径 | 类型 | 说明 |
| --- | --- | --- |
| `/sdcard` | 符号链接 | 应用常用入口 |
| `/storage/self/primary` | 符号链接 | 指向当前用户的主存储 |
| `/storage/emulated` | 目录 | 多用户视图根 |
| `/storage/emulated/0` | 挂载点（FUSE） | 用户 0 的共享存储 |
| `/storage/emulated/<uid>` | 挂载点 | 其他用户的隔离视图 |
| `/mnt/user/0/primary` | 挂载点 | FUSE 实际挂载位置 |
| `/data/media/0` | 真实目录 | 数据实际存放 |

## 在启动链中的位置

`vold` 在用户解锁后挂载 `/mnt/user/<userId>/primary`，`init` 创建 `/sdcard` 等链接。FUSE 守护进程（`mediaprovider`）随后接管访问控制。

## 在验证链中的位置

不在 AVB 覆盖范围（属 `/data`）。

## 谁写入、谁更新

应用通过 MediaStore 或 SAF 写入；`shell` 可直接写 `/sdcard`。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| root 直接读写 `/data/media/0` | 绕过 FUSE 权限 |
| 修改 `/sdcard` 下文件 | 不影响系统完整性 |
| 隐藏 | `/sdcard` 无框架痕迹（除用户自建目录） |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/sdcard` 下出现 `Magisk`／`TWRP` 目录 | 用户操作痕迹（弱判据） |
| `/sdcard` 链接目标异常 | 被改（罕见） |

## 查看与取证命令

```sh
adb shell 'ls -l /sdcard /storage/self/primary /storage/emulated'
adb shell 'readlink -f /sdcard'
adb shell 'mount | grep -E "emulated|media"'
adb shell 'df -h /sdcard'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `/sdcard` 为空 | FUSE 未启动或未解锁 | 重启／解锁 |
| 应用看不到文件 | 分区存储限制 | 用 MediaStore／SAF |
| 权限拒绝 | scoped storage | 申请权限或改路径 |

## 与 `/data/media/0` 的区别

| 项 | `/sdcard` | `/data/media/0` |
| --- | --- | --- |
| 访问路径 | FUSE | 直接文件系统 |
| 权限模型 | MediaProvider 控制 | 文件模式位 |
| 应用可见 | 是（受权限） | 否（除 root） |
| 多用户 | 隔离视图 | 同一物理目录 |

## 为什么不是分区

`sdcard` 在早期 Android（1.x–2.x）曾是真实分区。Android 3.0 起改为 `/data` 下的模拟存储，`/sdcard` 保留为兼容入口。所以现在看到「sdcard 分区」的说法都是历史遗留。

[Android 共享存储](https://developer.android.com/training/data-storage/shared) · [分区存储](https://developer.android.com/about/versions/11/privacy/storage) · [下一篇：mnt](06-mnt.md)
