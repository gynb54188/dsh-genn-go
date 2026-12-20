# 隐藏属性与 cmdline

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`ro.boot.*` 源自 `/proc/cmdline`，两者一致性是检测的关键交叉点。

## 作用

属性是检测方最容易读、也最容易被伪造的一层。真正的难点不是改值，而是**让所有来源一致**。

## 内容与格式

三个来源：

| 来源 | 可改性 | 一致性角色 |
| --- | --- | --- |
| `ro.*` 属性（内存副本） | 可（`resetprop`） | 被伪造对象 |
| `/proc/cmdline` | 不可（内核生成） | **校验基准** |
| `/system/build.prop` | 需改分区 | 静态基准 |

## 在启动链中的位置

`init` 从 `cmdline` 与 `build.prop` 导入属性；`resetprop` 在之后改内存副本。

## 在验证链中的位置

与 AVB 无关，但与「解锁状态」强相关：`ro.boot.flash.locked` 来自 bootloader。

## 谁写入、谁更新

| 写入方 | 范围 |
| --- | --- |
| bootloader | `androidboot.*` |
| `init` | 从 `build.prop` 导入 |
| `resetprop` | 内存副本 |
| 内核补丁 | `cmdline` 本身 |

## 槽位与动态分区关系

`ro.boot.slot_suffix` 由 bootloader 依据 `misc` 决定。

## 与 Root 的关系

### 常规做法

```sh
resetprop -n ro.debuggable 0
resetprop -n ro.build.tags release-keys
resetprop -n ro.build.type user
resetprop -n service.adb.root 0
```

### 一致性检查

```sh
# 属性值
adb shell 'getprop ro.boot.verifiedbootstate'
# 源头值
adb shell 'cat /proc/cmdline | tr " " "\n" | grep verifiedbootstate'
```

两者不一致 = 属性被改过。这是检测方成本最低、命中率最高的判据之一。

### 边界

| 目标 | 能否做到 |
| --- | --- |
| 让 `getprop` 返回正常值 | 能 |
| 让 `cmdline` 也正常 | 需改内核 |
| 让两者都正常且不破坏 AVB | **不能**（改内核即改 `boot`） |

第三行是硬边界：属性层伪装永远留下 `cmdline` 这个对照源。

## 检测信号

| 判据 | 强度 |
| --- | --- |
| 属性与 `cmdline` 不一致 | 极高 |
| `ro.build.type=user` 但 `ro.debuggable=1` | 高 |
| `ro.boot.verifiedbootstate=green` 但 `flash.locked=0` | 高 |
| 属性缺失（被 `--delete`） | 中 |

## 查看与取证命令

```sh
adb shell 'getprop | grep -E "ro\.(debuggable|build\.(type|tags)|boot\.)"'
adb shell 'cat /proc/cmdline'
adb shell 'cat /system/build.prop | grep -E "ro\.(build|debuggable)" | head'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 改属性后应用崩溃 | 改坏了关键属性 | 重启恢复 |
| 属性不生效 | 改的时机太晚 | 放到 `post-fs-data` |
| 与 `cmdline` 矛盾被发现 | 只改了属性 | 需内核级方案 |

## 与其他面的关系

| 面 | 是否依赖本面 |
| --- | --- |
| 隐藏包名 | 否 |
| 隐藏挂载 | 否 |
| 隐藏进程 | 否 |
| 隐藏一致性 | **是**（本面是主要矛盾源） |

[返回隐藏 Root](README.md) · [属性与文件伪装](../02-规避手法/02-属性与文件伪装.md) · [下一篇：隐藏应用列表](07-隐藏应用列表.md)

[Magisk 技术细节](https://topjohnwu.github.io/Magisk/details.html) · [AOSP SELinux](https://source.android.com/docs/security/features/selinux)
