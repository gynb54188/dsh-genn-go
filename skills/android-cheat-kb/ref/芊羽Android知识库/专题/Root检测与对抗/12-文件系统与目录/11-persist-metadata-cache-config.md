# persist、metadata、cache、config

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`/config` 为 configfs 挂载点；`/persist` 内容由厂商定义。

## 作用

四个「状态与临时」目录，性质各不相同：

| 路径 | 性质 | 可否清理 |
| --- | --- | --- |
| `/persist` | 厂商校准与 DRM，跨刷机保留 | **不可** |
| `/metadata` | 加密元数据 | 不可（清则数据不可读） |
| `/cache` | 临时数据、OTA 缓存 | 可 |
| `/config` | configfs，运行时配置（USB gadget 等） | 内存态 |

## 内容与格式

`/persist`（厂商定义，常见内容）：

| 内容 | 说明 |
| --- | --- |
| 传感器校准 | 加速度计、陀螺仪、光感 |
| 显示校准 | 色温、亮度曲线 |
| DRM 密钥 | Widevine |
| 触摸参数 | 触控面板校准 |

`/metadata`：`dm-default-key` 的密钥材料，受 SELinux 严格限制。

`/cache`：OTA 包、recovery 日志、部分系统缓存。

`/config`：

| 路径 | 内容 |
| --- | --- |
| `/config/usb_gadget` | USB 功能配置 |
| `/config/printk` | 内核日志级别 |

## 在启动链中的位置

`init` 在第二阶段挂载 `/persist`、`/cache`；`/metadata` 在 `vold` 初始化时使用；`/config` 由内核挂载。

## 在验证链中的位置

均**不在** AVB 覆盖范围。

## 谁写入、谁更新

| 路径 | 写入方 |
| --- | --- |
| `/persist` | 出厂、维修工具 |
| `/metadata` | `vold` |
| `/cache` | OTA、recovery |
| `/config` | 内核、`init` |

## 槽位与动态分区关系

`/persist`、`/metadata`、`/cache` 为独立分区，不分槽。

## 与 Root 的关系

| 路径 | 关系 |
| --- | --- |
| `/persist` | 与 Root 无关，**不要动** |
| `/metadata` | 与 FBE 绑定 |
| `/cache` | 可放临时脚本，Magisk 日志曾在此 |
| `/config` | 无关 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/persist` 被格式化 | 校准全失 |
| `ro.crypto.state` 非 `encrypted` | 加密被关 |
| `/cache` 有框架日志 | Magisk 痕迹 |

## 查看与取证命令

```sh
adb shell 'ls -la /persist 2>/dev/null | head'
adb shell 'ls -la /metadata 2>/dev/null | head'
adb shell 'df -h /cache'
adb shell 'ls /config 2>/dev/null'
adb shell 'getprop ro.crypto.state'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 传感器漂移 | `/persist` 校准丢失 | 专用工具重校准 |
| 开机提示密码错 | `/metadata` 与 `/data` 不匹配 | 格式化 `/data`（丢数据） |
| OTA 空间不足 | `/cache` 满 | 清理 |

## 风险等级

| 路径 | 误操作后果 | 可逆性 |
| --- | --- | --- |
| `/persist` | DRM 降级、传感器失准 | 极低 |
| `/metadata` | 数据不可解密 | 低 |
| `/cache` | 无 | 完全可逆 |
| `/config` | 临时功能异常 | 重启恢复 |

[Android 加密](https://source.android.com/docs/security/features/encryption) · [Linux configfs](https://docs.kernel.org/usb/gadget_configfs.html) · [下一篇：其他根目录](12-其他根目录.md)
