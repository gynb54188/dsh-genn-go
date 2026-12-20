# boot state 传播与伪造边界

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`androidboot.*` 参数由 bootloader 写入内核命令行，用户态只读。

## 作用

bootloader 的校验结论要通过一条链传到应用层。理解这条链，才能知道「哪些值能伪造、哪些不能」。

## 内容与格式

传播链：

```text
bootloader 校验结果
    ↓ 写入内核命令行 androidboot.verifiedbootstate=green
    ↓ 内核把 cmdline 暴露为 /proc/cmdline
init 读取 cmdline，导出为属性 ro.boot.verifiedbootstate
    ↓ 属性服务
应用通过 getprop / SystemProperties 读取
```

涉及的属性：

| 属性 | 来源参数 | 取值 |
| --- | --- | --- |
| `ro.boot.verifiedbootstate` | `androidboot.verifiedbootstate` | `green`／`yellow`／`orange` |
| `ro.boot.flash.locked` | `androidboot.flash.locked` | `0`／`1` |
| `ro.boot.veritymode` | `androidboot.veritymode` | `enforcing`／`logging`／`disabled` |
| `ro.boot.vbmeta.digest` | `androidboot.vbmeta.digest` | 十六进制 |
| `ro.boot.slot_suffix` | `androidboot.slot_suffix` | `_a`／`_b` |
| `ro.boot.warranty_bit` | `androidboot.warranty_bit` | `0`／`1` |

## 在启动链中的位置

发生在「bootloader 完成校验」到「`init` 解析 cmdline」之间。之后 `init` 还会追加自己的参数（如 `androidboot.selinux`）。

## 在验证链中的位置

这些属性是验证链的**输出**，不是输入。它们本身不被验证，但可以互相交叉验证。

## 谁写入、谁更新

| 写入方 | 说明 |
| --- | --- |
| bootloader | 主要来源，不可被用户态改 |
| 内核 | 追加 `androidboot.selinux` 等 |
| `init` | 可覆盖部分（需编译时配置） |

## 槽位与动态分区关系

`slot_suffix` 由 bootloader 依据 `misc` 决定，反映当前启动槽。

## 与 Root 的关系

### 能改的

| 目标 | 手段 | 代价 |
| --- | --- | --- |
| `ro.boot.*` 属性值 | `resetprop`（只改内存副本） | 与 `/proc/cmdline` 矛盾 |
| 内核命令行 | 重编译内核或改 boot 镜像 | 破坏 AVB |
| bootloader 参数 | 改 bootloader | 极高风险 |

### 不能改的

| 事实 | 原因 |
| --- | --- |
| `/proc/cmdline` 内容 | 内核生成，只读 |
| 熔丝状态 | 硬件不可逆 |
| `vbmeta` 签名 | 无私钥 |

**关键结论**：`resetprop` 改的是属性副本，`/proc/cmdline` 保持原样。两者一对比就能发现伪造：

```sh
adb shell 'getprop ro.boot.verifiedbootstate'
adb shell 'cat /proc/cmdline | tr " " "\n" | grep verifiedbootstate'
```

输出不一致 = 属性层被改过。

## 检测信号

| 判据 | 权重 | 说明 |
| --- | --- | --- |
| 属性与 `cmdline` 不一致 | 最高 | 直接证明伪造 |
| `verifiedbootstate` 非 `green` | 高 | 解锁或校验失败 |
| `flash.locked=0` | 高 | 已解锁 |
| `veritymode` 非 `enforcing` | 高 | 验证被关 |

## 查看与取证命令

```sh
adb shell 'cat /proc/cmdline'
adb shell 'getprop | grep ro.boot'
adb shell 'cat /proc/cmdline | tr " " "\n" | sort > /sdcard/cmd.txt'
adb shell 'getprop | grep "ro.boot" | sed "s/^\[//;s/\]: \[/=/" | sort > /sdcard/prop.txt'
```

两份文件可离线比对。

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 属性值明显不合理（如 `green` 但已解锁） | 被 `resetprop` 改过 | 重启恢复原值 |
| 应用读到 `orange` | 已解锁 | 正常 |
| 属性缺失 | `init` 未导出 | 检查 `init.rc` 或编译配置 |

## 伪造的极限

| 手段 | 消除的属性矛盾 | 留下的新痕迹 |
| --- | --- | --- |
| `resetprop` 改 `ro.boot.*` | 属性层看起来正常 | `cmdline` 不一致 |
| 重编译内核改 cmdline | `cmdline` 也正常 | 内核哈希与官方不符、`boot` 校验失败 |
| 改 bootloader | 全链一致 | 几乎不可行 |

所以「完全伪造 boot state」只在「连 bootloader 一起改」时成立，而那时设备已经不是「隐藏 Root」，而是「自制固件」。

相关内容见 [指纹一致性与环境伪装](../02-规避手法/10-指纹一致性与环境伪装.md) 与 [BL 锁与代价链](../07-Bootloader与TEE/01-BL锁与代价链.md)。

[AOSP 属性系统](https://source.android.com/docs/core/architecture/init/property-system) · [验证启动](https://source.android.com/docs/security/features/verifiedboot) · [下一篇：Virtual A/B 与 snapshot](09-VirtualAB与snapshot.md)
