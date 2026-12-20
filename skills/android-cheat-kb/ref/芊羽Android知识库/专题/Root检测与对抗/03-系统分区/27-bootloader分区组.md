# bootloader 分区组

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：分区名随平台差异极大，本篇以高通为例；联发科见 [平台私有分区](../03B-平台私有分区/04-联发科分区组.md)。

## 作用

bootloader 分区组装的是「在内核之前运行的代码」：引导、可信执行环境、电源管理、安全配置。它们不属于 Android，属于芯片平台。

**这一组分区刷错的后果是设备彻底变砖**（无法进 fastboot），只能靠 EDL／9008 模式救回。

## 内容与格式

高通平台常见成员：

| 分区 | 作用 |
| --- | --- |
| `xbl` | eXtensible Boot Loader，第一阶段引导 |
| `xbl_config` | XBL 配置数据 |
| `abl` | Android Boot Loader，加载内核、校验 AVB |
| `tz` | TrustZone 镜像，可信执行环境 |
| `tz_qa` | TZ 测试镜像（部分机型） |
| `hyp` | Hypervisor，虚拟化支持 |
| `rpm` | Resource Power Manager，电源管理 |
| `pmic` | 电源管理 IC 配置 |
| `devcfg` | 设备配置（含熔丝设置） |
| `aop` | Always On Processor 固件 |
| `qupfw` | QUP 固件（串行接口） |
| `multiimgoem` | 多镜像 OEM 配置 |
| `keymaster` | 密钥master 可信应用 |
| `cmnlib`／`cmnlib64` | 通用库（安全相关） |
| `mdtp` | 调制解调器调试 |
| `storsec` | 存储安全 |
| `spss` | 安全处理器子系统 |

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "xbl|abl|tz|hyp|rpm|pmic|devcfg|aop|qupfw|keymaster|cmnlib|storsec"'
```

## 在启动链中的位置

```text
PBL（芯片内固化，不可改）
  ↓
XBL（xbl 分区）
  ↓ 初始化 DDR、时钟
ABL（abl 分区）
  ↓ 读 vbmeta、校验分区、决定启动状态
  ↓ 加载 boot / vendor_boot
内核
```

`tz` 与 `hyp` 在内核之前或并行初始化，提供安全世界与虚拟化能力。

## 在验证链中的位置

bootloader 自身**不被 AVB 验证**——它是信任根。它的完整性由芯片的熔丝（fuse）与签名链保证。

`devcfg` 中的熔丝设置决定「是否允许解锁 bootloader」，这是 OEM 控制解锁的技术手段。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| 官方固件包 | 含完整 bootloader 组 |
| `fastboot flash` | 单分区刷写（**极高风险**） |
| EDL 模式 | 芯片级刷写，救砖用 |

**不要单独刷 bootloader 组中的某个分区**，除非确认版本完全匹配。XBL 与 ABL 版本错配会导致无法启动。

## 槽位与动态分区关系

不分槽，不在 `super` 内。部分机型有 `xbl_a`／`xbl_b`（A/B bootloader），少见。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 解锁 bootloader | 改 `devcfg` 或经官方流程 |
| 刷第三方内核 | 只动 `boot`，不动这组 |
| 救砖 | EDL 刷完整固件 |
| 隐藏 | 无关（这组不在用户态可见） |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `ro.boot.verifiedbootstate` | 由 ABL 设置 |
| `ro.boot.flash.locked` | 由 ABL／`devinfo` 决定 |
| bootloader 版本与固件不符 | `fastboot getvar version-bootloader` |

```sh
adb shell 'getprop ro.bootloader'
fastboot getvar version-bootloader
```

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "xbl|abl|tz|hyp"'
adb shell 'getprop ro.bootloader'
adb shell 'getprop ro.boot.hardware'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 完全无反应 | XBL 损坏 | EDL／9008 模式刷机 |
| 只进 EDL | ABL 损坏 | 同上 |
| 能进 fastboot 但无法启动 | 部分 bootloader 分区损坏 | 刷完整固件 |
| 解锁状态异常 | `devcfg` 熔丝被改 | 通常不可逆 |

## 与「解锁」的关系

解锁 bootloader 的本质是让 ABL 跳过验证。实现方式随 OEM：

| 方式 | 说明 |
| --- | --- |
| 官方解锁命令 | `fastboot flashing unlock`，需在开发者选项授权 |
| 熔丝位 | 一次性烧写，不可逆 |
| 厂商服务器校验 | 需联网申请（部分品牌） |

解锁后 `ro.boot.flash.locked` 变 0，这是所有检测的起点。

[AOSP bootloader](https://source.android.com/docs/core/architecture/bootloader) · [锁定与解锁](https://source.android.com/docs/core/architecture/bootloader/locking_unlocking) · [下一篇：GPT 与 by-name](28-GPT与by-name.md)
