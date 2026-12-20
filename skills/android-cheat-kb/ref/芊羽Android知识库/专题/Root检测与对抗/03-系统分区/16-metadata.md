# metadata 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`metadata` 与 `dm-default-key` 配合，用于 FBE 的密钥管理。

## 作用

`metadata` 存放加密相关的元数据：`dm-default-key` 的密钥材料、目录加密的策略信息。它与 `userdata` 的加密绑定，是「数据能不能读出来」的关键。

注意区分：**`metadata` 分区** 与 **`super` 内的 LP metadata** 是两回事。前者是独立分区，后者是 `super` 的内部结构。

## 内容与格式

通常是一个较小的 ext4 分区（几十 MB），挂载到 `/metadata`：

```sh
adb shell 'ls -la /metadata 2>/dev/null'
adb shell 'mount | grep metadata'
adb shell 'ls -l /dev/block/by-name/metadata'
```

内容受 SELinux 严格限制，普通应用无法读取。

## 在启动链中的位置

```text
init → 挂载 metadata → vold 读取密钥材料
     → 用 dm-default-key 解锁 userdata
     → 用户解锁后 /data 可读
```

若 `metadata` 损坏或密钥不匹配，`userdata` 无法解密，表现为「开机后提示密码错误」或「数据全部不可读」。

## 在验证链中的位置

`metadata` **不在** AVB 覆盖范围。它属于不可更新分区，内容由设备自身生成。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 初始化 |
| 首次开机 | 生成密钥材料 |
| 恢复出厂 | 重建 |
| OTA | 通常不动 |

## 槽位与动态分区关系

独立分区，不分槽，不在 `super` 内。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 解锁后解密 | `userdata` 仍加密，Root 进程也需通过 vold |
| 备份 `userdata` | 无 `metadata` 则备份不可读 |
| 换主板/刷机 | `metadata` 与 `userdata` 必须配套 |

第三条是实践中的常见坑：只备份 `userdata` 镜像而不备份 `metadata`，恢复后数据不可读。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `ro.crypto.state` 非 `encrypted` | 加密被关闭 |
| `ro.crypto.type` 非 `file` | 使用旧式全盘加密 |
| `vold.decrypt` 状态异常 | 解密流程被干预 |

```sh
adb shell 'getprop ro.crypto.state'
adb shell 'getprop ro.crypto.type'
adb shell 'getprop vold.decrypt'
adb shell 'getprop ro.crypto.volume.filenames_mode'
```

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/metadata'
adb shell 'dumpsys mount | head -30'
adb shell 'getprop | grep -i crypto'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 开机提示密码错误 | 密钥材料与 `userdata` 不匹配 | 格式化 `userdata`（数据丢失） |
| 数据不可读 | `metadata` 损坏 | 同上 |
| 加密未启用 | 出厂配置异常或被人为关闭 | 恢复出厂设置 |

**格式化 `userdata` 是不可逆操作**，做之前确认数据已备份，且备份包含 `metadata`。

## 与 FBE 的关系

| 类型 | 属性 | 说明 |
| --- | --- | --- |
| FBE（文件级加密） | `ro.crypto.type=file` | 按文件加密，支持直接启动（Direct Boot） |
| FDE（全盘加密） | `ro.crypto.type=block` | Android 10 起弃用 |

FBE 下，`/data/adb` 在用户解锁后可用。这解释了为什么 Magisk 的模块脚本要等到 `post-fs-data`（此时 `/data` 已挂载）才能访问模块目录。

[AOSP 加密](https://source.android.com/docs/security/features/encryption) · [FBE](https://source.android.com/docs/security/features/encryption/file-based) · [下一篇：vbmeta 家族](17-vbmeta家族.md)
