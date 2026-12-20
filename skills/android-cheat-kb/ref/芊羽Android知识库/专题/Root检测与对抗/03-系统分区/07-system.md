# system 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：Android 13+ 主流机型使用 EROFS；`system` 与 `system_ext` 可打包为 SSI 复用。

## 作用

`system` 装 Android 框架与系统应用：`/system/framework`、`/system/app`、`/system/priv-app`、`/system/bin`、`/system/lib64`、`/system/etc`。它是「Android 系统」本体的所在。

## 内容与格式

| 路径 | 内容 |
| --- | --- |
| `/system/framework/` | `framework.jar`、`services.jar`、`android.jar` 相关 |
| `/system/app/` | 普通系统应用 |
| `/system/priv-app/` | 特权系统应用（可持签名级权限） |
| `/system/bin/` | toybox、`sh`、`app_process`、`linker64` |
| `/system/lib`、`lib64` | 系统共享库 |
| `/system/etc/` | 配置、权限白名单、`init` 脚本 |
| `/system/apex/` | 预装 APEX |
| `/system/build.prop` | 构建属性 |

文件系统：Android 13 起多为 EROFS（只读、压缩、随机访问快），旧机型为 ext4。挂载为只读。

```sh
adb shell 'mount | grep " /system "'
adb shell 'ls /system/priv-app | head'
```

## 在启动链中的位置

`init` 第二阶段挂载 `system`，随后启动 `servicemanager`、`zygote`。`zygote` 从 `system` 加载 `app_process` 与 `framework.jar`，所有应用进程由此派生。

## 在验证链中的位置

`vbmeta` 用 `hashtree` 描述符覆盖 `system`（分区大，用 Merkle 树 + `dm-verity` 实时校验）。

| 情况 | 结果 |
| --- | --- |
| 原样 | `green` |
| 改任一字节 | 读取时校验失败（`enforcing` 下 I/O 错误） |
| 关闭 verity | `veritymode=disabled` |

`dm-verity` 的关键点：**校验发生在读取时**，不是启动时。所以改过的块只有在被访问时才报错，表现为「某些功能随机崩溃」。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 写入非活动槽（或 `super` 内逻辑分区） |
| `fastbootd flash system` | 逻辑分区刷写 |
| `adb remount` | 需解锁 + 关 verity，现代 `user` 版通常不可用 |

## 槽位与动态分区关系

`system` 通常是 `super` 内的逻辑分区（`system_a`／`system_b`），映射为 `/dev/block/mapper/system`。

```sh
adb shell 'ls -l /dev/block/mapper/ | grep system'
adb shell 'lpdump 2>/dev/null | grep -A2 system'
```

## 与 Root 的关系

三条路径：

| 方案 | 做法 | 痕迹 |
| --- | --- | --- |
| Systemless（Magisk 模块） | overlay 叠加到 `/system` | `mountinfo` 出现 overlay + `upperdir=/data/adb` |
| 直接改分区 | 重挂可写后写入 | 破坏 verity，`verifiedbootstate` 变 `orange` |
| 改镜像重刷 | 修改 `system.img` 后刷入 | 同上，且 OTA 失败 |

第一条是现行主流：分区字节不变，只在挂载视图上叠加。检测方查 `mountinfo` 即可发现，见 [挂载表与命名空间](../01-检测面/04-挂载表与命名空间.md)。

## 检测信号

| 判据 | 命令 | 说明 |
| --- | --- | --- |
| `/system` 被 overlay | `grep " /system " /proc/self/mountinfo` | 含 `overlay` 即叠加 |
| `/system/bin/su` 存在 | `ls /system/bin/su` | 传统方案痕迹 |
| 系统应用签名异常 | `dumpsys package <pkg>` | 与预期证书不符 |
| `system` 哈希异常 | 读块设备计算 | 需系统权限 |

## 查看与取证命令

```sh
adb shell 'cat /proc/self/mountinfo | grep " /system "'
adb shell 'ls -lZ /system/bin/su 2>&1'
adb shell 'df -h /system'
adb shell 'getprop ro.system.build.fingerprint'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 部分应用随机崩溃 | `dm-verity` 校验失败 | 刷回官方 `system` |
| 开机卡在动画 | 框架文件损坏 | 同上 |
| OTA 失败 | `system` 哈希与 `vbmeta` 不符 | 先恢复原镜像 |
| 应用权限异常 | `priv-app` 被替换 | 同上 |

`system` 与 `system_ext` 常打包为 SSI（Shared System Image）跨机型复用，因此同 Android 版本的 `/system` 内容高度相似——这使「与同版本零售机对比」成为可行判据。

[AOSP 分区：system](https://source.android.com/docs/core/architecture/partitions) · [dm-verity](https://source.android.com/docs/security/features/verifiedboot/dm-verity) · [下一篇：system_ext](08-system_ext.md)
