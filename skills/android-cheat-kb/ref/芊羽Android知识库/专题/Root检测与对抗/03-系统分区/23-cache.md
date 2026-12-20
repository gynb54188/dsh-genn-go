# cache 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：无缝更新（A/B）设备上 `cache` 为可选分区，部分机型已取消。

## 作用

`cache` 存临时数据：OTA 包暂存、recovery 日志、部分系统缓存。它不需要 bootloader 可写，但需要可擦除。

AOSP 说明：分区大小取决于设备类型与 `userdata` 剩余空间，通常 50–100 MB 足够。

## 内容与格式

ext4 或 f2fs，挂载到 `/cache`：

```sh
adb shell 'df -h /cache 2>/dev/null'
adb shell 'ls -la /cache 2>/dev/null | head'
adb shell 'mount | grep cache'
```

A/B 设备上该分区可能不存在，OTA 直接写入非活动槽，无需 `cache` 中转。

## 在启动链中的位置

不参与启动。`init` 挂载后仅供 OTA 与 recovery 使用。

## 在验证链中的位置

**不在** AVB 覆盖范围。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| OTA | 下载包暂存 |
| recovery | 日志与临时文件 |
| 系统 | 缓存清理 |
| 用户 | 可安全清理 |

## 槽位与动态分区关系

独立分区，不分槽。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| Magisk 日志 | 部分版本把日志写在此 |
| 临时脚本存放 | 可放，但不持久 |
| 隐藏 | 无关 |

```sh
adb shell 'su -c "cat /cache/magisk.log 2>/dev/null | tail -30"'
```

Magisk 的启动日志在部分机型上位于 `/cache/magisk.log`，是排查模块问题的第一手材料。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/cache` 中有框架日志 | Magisk 痕迹 |
| `/cache` 中有 OTA 残留 | 更新失败痕迹 |
| 空间异常占满 | 缓存未清理 |

## 查看与取证命令

```sh
adb shell 'df -h /cache'
adb shell 'ls -la /cache'
adb shell 'su -c "ls -la /cache | grep -iE \"magisk|supersu|twrp\""'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| OTA 失败提示空间不足 | `cache` 满 | 清理 `cache` |
| recovery 无法写入日志 | 分区损坏 | 格式化 `cache`（安全） |
| 反复提示更新 | 包残留 | 清理后重试 |

`cache` 是少数可以放心格式化的分区之一（另一个是 `userdata`，但会丢数据）。

## 与其他分区的对比

| 分区 | 可格式化 | 数据价值 |
| --- | --- | --- |
| `cache` | 是 | 无（临时） |
| `userdata` | 是 | 全部用户数据 |
| `persist` | 否 | 校准（不可恢复） |
| `misc` | 不建议 | 启动命令 |

[AOSP 分区：cache](https://source.android.com/docs/core/architecture/partitions) · [A/B 更新](https://source.android.com/docs/core/ota/ab) · [下一篇：userdata](24-userdata.md)
