# /mnt

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`/mnt/runtime/*` 为分区存储引入的隔离视图；`/mnt/pass_through` 供特殊场景。

## 作用

`/mnt` 是各类挂载点的父目录，尤其承载**按用户与访问模式隔离的存储视图**。这是 Android 存储沙箱的实现基础。

## 内容与格式

| 路径 | 用途 |
| --- | --- |
| `/mnt/user/<userId>/primary` | 该用户的共享存储（FUSE） |
| `/mnt/user/<userId>/emulated` | 多用户模拟存储根 |
| `/mnt/runtime/default/<userId>` | 默认访问视图 |
| `/mnt/runtime/read/<userId>` | 只读视图 |
| `/mnt/runtime/write/<userId>` | 可写视图 |
| `/mnt/installer/<userId>` | 安装器视图（包安装时） |
| `/mnt/androidwritable/<userId>` | 兼容旧应用的视图 |
| `/mnt/pass_through/<userId>` | 直通视图（少数场景） |
| `/mnt/vendor/*` | vendor 侧挂载（如 `/mnt/vendor/persist`） |
| `/mnt/product/*` | product 侧挂载 |
| `/mnt/expand/<uuid>` | 可 adopted 的扩展存储 |
| `/mnt/media_rw/<uuid>` | 外部介质（SD 卡、U 盘） |

## 在启动链中的位置

`vold` 在用户解锁后创建 `/mnt/user/*`，并按 zygote 的挂载命名空间派生 `runtime` 视图。

## 在验证链中的位置

不在 AVB 覆盖范围。

## 谁写入、谁更新

`vold` 与 `init`。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| `/mnt/vendor/persist` | 部分平台把 persist 挂这里 |
| `/mnt/media_rw` | root 可直接访问外部介质 |
| `/mnt/runtime` 视图差异 | 应用看到的存储范围不同 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/mnt` 下出现非标准挂载 | 第三方工具 |
| `/mnt/vendor` 内容异常 | vendor 层被改 |

## 查看与取证命令

```sh
adb shell 'ls -la /mnt'
adb shell 'ls -la /mnt/user/0'
adb shell 'cat /proc/self/mountinfo | grep " /mnt/"'
adb shell 'ls /mnt/media_rw 2>/dev/null'
```

## 故障表现与恢复

| 现象 | 原因 |
| --- | --- |
| `/mnt/user/0/primary` 缺失 | vold 未完成挂载 |
| 应用读不到存储 | 视图错误或权限不足 |
| `/mnt/expand` 报错 | 扩展存储未格式化 |

## 为什么需要 runtime 视图

分区存储要求「同一个应用在不同场景看到不同的存储范围」。实现方式是给不同进程不同的挂载命名空间，`/mnt/runtime/{default,read,write}` 就是这三套视图。这也是为什么「同一个路径在不同进程里内容不同」——不是 bug，是设计。

[Android 存储架构](https://source.android.com/docs/core/storage) · [分区存储](https://developer.android.com/about/versions/11/privacy/storage) · [下一篇：etc](07-etc.md)
