# vendor_dlkm 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`vendor_dlkm` 自 Android 11 引入，把厂商内核模块从 `vendor` 分离。

## 作用

`vendor_dlkm` 装厂商内核模块（`.ko`）。分离的目的：内核模块可独立更新，不必重刷整个 `vendor`。

对 Root 的意义：**KernelSU 的 LKM 模式常把 `kernelsu.ko` 放在这里**，因为它是「内核模块但不改内核镜像」的天然落点。

## 内容与格式

ext4，挂载到 `/vendor_dlkm`：

```text
/vendor_dlkm
└── lib/modules/
    └── <内核版本>/
        ├── modules.dep
        ├── modules.load
        ├── modules.softdep
        └── *.ko
```

```sh
adb shell 'ls /vendor_dlkm/lib/modules/'
adb shell 'cat /vendor_dlkm/lib/modules/*/modules.load'
adb shell 'ls /vendor_dlkm/lib/modules/*/ | grep -c "\.ko"'
```

## 在启动链中的位置

`init` 第二阶段按 `modules.load` 顺序加载。加载失败会记录 `dmesg`，不一定阻止启动。

```text
init → 挂载 /vendor_dlkm → 加载模块 → 启动 vendor 服务
```

## 在验证链中的位置

由 `vbmeta` 或 `vbmeta_vendor` 用 `hashtree` 覆盖。

| 情况 | 结果 |
| --- | --- |
| 原样 | `green` |
| 加入第三方 `.ko` | 校验失败 → `orange` |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 随系统更新 |
| `fastbootd` | 逻辑分区刷写 |
| 手工（解锁后） | 挂载可写后放入 `.ko`，破坏验证 |

## 槽位与动态分区关系

位于 `super` 内，A/B 设备为 `vendor_dlkm_a`／`vendor_dlkm_b`。

```sh
adb shell 'ls -l /dev/block/mapper/ | grep vendor_dlkm'
```

## 与 Root 的关系

| 方案 | 做法 | 影响 |
| --- | --- | --- |
| KernelSU LKM | 放入 `kernelsu.ko` | 改 `vendor_dlkm`，破坏验证 |
| 模块化隐藏 | 用 `.ko` 做内核级隐藏 | 同上 |
| Magisk | 不使用此分区 | 无影响 |

放入第三方模块后：

```sh
adb shell 'lsmod | grep -i kernelsu'
adb shell 'dmesg | grep -i kernelsu | head'
```

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `lsmod` 有磁盘清单外的模块 | 非原厂加载 |
| `vendor_dlkm` 出现 overlay | 模块叠加 |
| `.ko` 文件哈希异常 | 被替换 |
| `dmesg` 出现非常规模块名 | 加载痕迹 |

对比脚本：

```sh
adb shell 'lsmod | awk "NR>1{print \$1}" | sort > /sdcard/loaded.txt'
adb shell 'ls /vendor_dlkm/lib/modules/*/*.ko | xargs -n1 basename | sed "s/\.ko//" | sort > /sdcard/disk.txt'
adb shell 'comm -23 /sdcard/loaded.txt /sdcard/disk.txt'
```

输出即「已加载但不在磁盘清单」的模块——正常应为空。

## 查看与取证命令

```sh
adb shell 'uname -r'
adb shell 'ls /vendor_dlkm/lib/modules/'
adb shell 'lsmod'
adb shell 'cat /proc/modules | head'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 硬件功能缺失 | 模块未加载 | 检查 `modules.load` |
| 内核 panic | `.ko` 与内核 ABI 不符 | 删除该 `.ko` 或刷回 |
| 开机循环重启 | 模块在早期崩溃 | 进 recovery 挂载删除 |
| OTA 失败 | 分区哈希不符 | 恢复原分区 |

第三条最危险：模块加载后立即崩溃会导致无法进系统。恢复需在 recovery 或 `fastbootd` 下操作。

## 与 system_dlkm 的取舍

| 需求 | 分区 |
| --- | --- |
| 厂商驱动 | `vendor_dlkm` |
| GKI 通用模块 | `system_dlkm` |
| 板级定制驱动 | `odm_dlkm` |
| Root 框架 LKM | `vendor_dlkm`（实践惯例） |

[AOSP GKI 模块分区](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [KernelSU LKM](https://kernelsu.org/zh_CN/guide/installation.html) · [下一篇：odm_dlkm](14-odm_dlkm.md)
