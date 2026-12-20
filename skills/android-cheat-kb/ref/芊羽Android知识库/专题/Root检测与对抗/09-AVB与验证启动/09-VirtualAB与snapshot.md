# Virtual A/B 与 snapshot

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：Virtual A/B 自 Android 11 起为推荐方案；早期为传统 A/B（双份分区）。

## 作用

Virtual A/B 用「快照 + COW（copy-on-write）」替代「两份完整分区」，节省存储空间，同时保留无缝更新能力。

对 Root 的直接后果：**OTA 后 Root 会丢失**，因为新版本写在快照里，`boot`／`init_boot` 也被替换。

## 内容与格式

传统 A/B：

```text
system_a（完整）+ system_b（完整） = 2 倍空间
```

Virtual A/B：

```text
system（单份）+ /data 中的 COW 快照
    ↓ OTA 时只记录差异块
```

关键组件：

| 组件 | 作用 |
| --- | --- |
| `snapshotctl` | 管理快照设备 |
| `/data/snapshots/` | 快照数据存放 |
| `dm-snapshot` | 内核设备映射 |
| COW 设备 | 记录被修改的块 |

```sh
adb shell 'ls /data/snapshots 2>/dev/null'
adb shell 'snapshotctl dump 2>/dev/null | head -20'
adb shell 'getprop ro.virtual_ab.enabled'
adb shell 'getprop ro.virtual_ab.compression.enabled'
```

## 在启动链中的位置

```text
OTA 下载 → 写入快照（不动原分区）
    ↓ 标记「下次从快照启动」
重启 → init 检测快照 → 用 dm-snapshot 合并视图启动
    ↓ 后台合并（merge）
合并完成 → 快照释放，新内容成为正式分区
```

合并期间设备可用，但存储压力较大。

## 在验证链中的位置

快照内容同样受 AVB 校验（`hashtree` 覆盖合并后的视图）。因此 OTA 包本身必须是签名的。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| OTA | 写快照 |
| `snapshotctl` | 手动管理（需 root） |
| 合并 | 系统后台完成 |

## 槽位与动态分区关系

Virtual A/B 设备仍有 `_a`／`_b` 槽位，但只有一份实际数据，另一槽是快照视图。

```sh
adb shell 'getprop ro.boot.slot_suffix'
adb shell 'getprop ro.virtual_ab.enabled'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| OTA 后 Root 消失 | 新 `boot`／`init_boot` 未被修补 |
| 合并期间刷机 | 高风险，可能导致状态不一致 |
| 快照占用空间 | 大版本更新时 `/data` 空间骤降 |

**实践建议**：OTA 前先禁用 Magisk 模块（或用「安装到未使用槽位」功能），OTA 完成后再重新修补。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/data/snapshots` 有残留 | 更新未完成 |
| `snapshotctl dump` 异常 | 状态不一致 |
| `/data` 空间异常 | 快照占用 |

## 查看与取证命令

```sh
adb shell 'getprop ro.virtual_ab.enabled'
adb shell 'getprop ro.virtual_ab.compression.enabled'
adb shell 'ls -la /data/snapshots 2>/dev/null'
adb shell 'df -h /data'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| OTA 后无法启动 | 快照合并失败 | 回滚到旧槽或刷完整固件 |
| `/data` 空间被占满 | 快照未合并 | 等待合并或清理 |
| Root 消失 | 新镜像未修补 | 重新修补 |
| 反复提示更新 | 合并中断 | 重新下载 OTA |

## 与传统 A/B 的对比

| 项 | 传统 A/B | Virtual A/B |
| --- | --- | --- |
| 空间占用 | 2 倍 | 约 1 倍 + 快照 |
| OTA 速度 | 快（直接写另一槽） | 较慢（写差异） |
| Root 影响 | 新槽未修补 | 同上 |
| 恢复难度 | 切槽即可 | 需处理快照 |

[Virtual A/B](https://source.android.com/docs/core/ota/virtual_ab) · [A/B 更新](https://source.android.com/docs/core/ota/ab) · [下一篇：验证失败与恢复](10-验证失败与恢复.md)
