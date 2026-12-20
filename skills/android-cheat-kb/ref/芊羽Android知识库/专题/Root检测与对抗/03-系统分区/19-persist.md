# persist 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`persist` 为厂商私有分区，内容与格式随平台不同。

## 作用

`persist` 存需要跨刷机保留的设备数据：传感器校准、显示校准、DRM 密钥、设备唯一信息、触摸参数。它是「这台设备为什么是这台设备」的物理载体之一。

**这是整台设备上最不该动的分区。** 它不随 OTA 更新，格式化后没有官方恢复手段。

## 内容与格式

高通平台常见为 ext4，挂载到 `/persist`；联发科平台可能是裸数据或专有格式。

| 内容 | 说明 |
| --- | --- |
| 传感器校准 | 加速度计、陀螺仪、接近传感器偏移 |
| 显示校准 | 色温、亮度曲线 |
| DRM 密钥 | Widevine 等 |
| 设备唯一信息 | 部分机型的序列号、MAC |
| 触摸校准 | 触控面板参数 |
| 指纹校准 | 部分机型 |

```sh
adb shell 'ls -l /dev/block/by-name/persist'
adb shell 'ls /persist 2>/dev/null | head'
adb shell 'mount | grep persist'
```

## 在启动链中的位置

`init` 挂载 `persist` 后，相关 HAL（传感器、显示、DRM）读取校准数据。读取失败通常不阻止启动，但功能会退化。

## 在验证链中的位置

`persist` **不在** AVB 覆盖范围。它是可写的厂商分区。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 写入校准数据 |
| 维修 | 专用工具重写 |
| OTA | 通常不动 |
| 用户 | **不应写** |

## 槽位与动态分区关系

独立分区，不分槽，不在 `super` 内。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| Root 操作 | 不需要动 `persist` |
| 某些「修复传感器」教程 | 让你清 `persist`——**错误做法** |
| 备份 | 可作为完整备份的一部分 |

见到「格式化 persist 修复传感器」这类教程应直接忽略：正确做法是重新校准，不是清空。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `persist` 被格式化 | 校准数据全失，传感器读数异常 |
| DRM 等级下降 | Widevine 从 L1 降到 L3 |
| 序列号异常 | 设备标识变化 |

```sh
adb shell 'getprop ro.serialno'
adb shell 'dumpsys media.drm | grep -i securityLevel'
```

## 查看与取证命令

```sh
adb shell 'ls -la /persist 2>/dev/null | head -20'
adb shell 'df -h /persist 2>/dev/null'
adb shell 'ls -l /dev/block/by-name/ | grep -i persist'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 传感器读数漂移 | 校准丢失 | 重新校准（需专用工具） |
| 自动亮度异常 | 光感校准丢失 | 同上 |
| Widevine 降级 | DRM 密钥丢失 | 通常不可恢复 |
| 触摸偏移 | 触控校准丢失 | 专用工具重写 |

**没有通用恢复方法。** 不同厂商的校准数据格式不同，工具也不公开。这就是为什么备份要在动手前做。

## 与其他「不可动」分区的对比

| 分区 | 丢了会怎样 | 可恢复性 |
| --- | --- | --- |
| `persist` | 校准与 DRM 失效 | 极低 |
| `modem`／`efs` | 无信号、无 IMEI | 低（需备份） |
| `frp` | 恢复出厂保护异常 | 中 |
| `metadata` | 数据不可解密 | 低（数据丢失） |

四个分区都属于「动手前必须备份」的范畴。

[AOSP 分区总览](https://source.android.com/docs/core/architecture/partitions) · [Widevine 与 DRM](https://source.android.com/docs/core/architecture/modular-system) · [下一篇：modem 与 radio](20-modem与radio.md)
