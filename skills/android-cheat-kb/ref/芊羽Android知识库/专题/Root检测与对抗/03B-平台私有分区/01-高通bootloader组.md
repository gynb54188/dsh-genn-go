# 高通 bootloader 组

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：分区集合随骁龙平台代际变化，以下为 SM 系列常见集合。

## 作用

高通平台的 bootloader 组负责「内核之前的全部初始化」：DDR、时钟、电源、安全世界、虚拟化。刷错即变砖。

## 内容与格式

| 分区 | 全称 | 职责 |
| --- | --- | --- |
| `xbl` | eXtensible Boot Loader | 第一阶段引导，初始化 DDR |
| `xbl_config` | XBL Config | XBL 的配置数据 |
| `abl` | Android Boot Loader | 加载内核、校验 AVB、决定启动状态 |
| `tz` | TrustZone | 可信执行环境（TEE） |
| `tz_qa` | TZ QA | TZ 测试镜像（部分机型） |
| `hyp` | Hypervisor | 虚拟化支持 |
| `rpm` | Resource Power Manager | 电源与资源管理 |
| `pmic` | PMIC | 电源管理 IC 配置 |
| `devcfg` | Device Config | 设备配置、熔丝设置 |
| `aop` | Always On Processor | 低功耗协处理器固件 |
| `qupfw` | QUP Firmware | 串行接口固件 |
| `keymaster` | Keymaster TA | 密钥管理可信应用 |
| `cmnlib`／`cmnlib64` | Common Library | 安全相关通用库 |
| `storsec` | Storage Security | 存储安全 |
| `multiimgoem` | Multi Image OEM | 多镜像 OEM 配置 |
| `spss` | Secure Processor SubSystem | 安全处理器 |

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "xbl|abl|tz|hyp|rpm|pmic|devcfg|aop|qupfw|keymaster|cmnlib|storsec|spss"'
```

## 在启动链中的位置

```text
PBL（芯片内固化）
  ↓ xbl
XBL → 初始化 DDR、加载 ABL
  ↓ abl
ABL → 读 vbmeta、校验、加载 boot
  ↓
内核
```

`tz` 与 `hyp` 在内核之前或并行初始化。

## 在验证链中的位置

bootloader 自身是信任根，不被 AVB 验证。`devcfg` 中的熔丝决定「是否允许解锁」。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| 官方固件包 | 含完整 bootloader 组 |
| `fastboot flash` | 单分区刷写（极高风险） |
| EDL／9008 | 芯片级刷写，救砖用 |

## 槽位与动态分区关系

不分槽（少数机型有 `xbl_a`／`xbl_b`）。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 解锁 | 官方流程或改 `devcfg` |
| 刷内核 | 只动 `boot`，不动这组 |
| 救砖 | EDL 刷完整固件 |
| 隐藏 | 用户态不可见，与隐藏无关 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `ro.bootloader` 与固件版本不符 | 被单独刷过 |
| `ro.boot.verifiedbootstate` | 由 ABL 设置 |
| `fastboot getvar version-bootloader` | 交叉验证 |

```sh
adb shell 'getprop ro.bootloader'
fastboot getvar version-bootloader
```

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "xbl|abl|tz|hyp"'
adb shell 'getprop ro.boot.hardware'
adb shell 'getprop ro.board.platform'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 完全无反应 | `xbl` 损坏 | EDL 刷机 |
| 只进 EDL | `abl` 损坏 | EDL 刷机 |
| 能进 fastboot 但不启动 | 部分分区损坏 | 刷完整固件 |
| TEE 功能异常 | `tz` 损坏 | 刷回官方 |

## 纪律

不要单独刷这组中的分区。版本错配（如新 `xbl` 配旧 `abl`）会导致无法启动，且不一定能进 fastboot。

[高通 bootloader 文档](https://source.android.com/docs/core/architecture/bootloader) · [AOSP 分区](https://source.android.com/docs/core/architecture/partitions) · [下一篇：高通校准与安全分区](02-高通校准与安全分区.md)
