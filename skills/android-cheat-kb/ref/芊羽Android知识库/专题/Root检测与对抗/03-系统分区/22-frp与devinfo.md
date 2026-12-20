# frp 与 devinfo

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`frp` 为 AOSP 定义；`devinfo` 为高通平台常见分区，名称随 OEM 变化。

## 作用

两个小分区，都存「设备状态位」而非代码：

| 分区 | 作用 |
| --- | --- |
| `frp` | Factory Reset Protection，记录「是否已绑定账号」 |
| `devinfo` | 设备状态位：解锁状态、保修标记、调试开关（OEM 自定义） |

## 内容与格式

裸数据，几 KB 到几十 KB。

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "frp|devinfo"'
adb shell 'su -c "dd if=/dev/block/by-name/frp bs=64 count=1 2>/dev/null | strings"'
```

`devinfo` 的内容随 OEM 定义，常见位包括：

| 位 | 含义 |
| --- | --- |
| unlocked | bootloader 已解锁 |
| tampered | 系统被修改 |
| warranty_void | 保修失效 |
| verified | 通过官方验证 |

## 在启动链中的位置

bootloader 在启动早期读取 `devinfo` 判断解锁状态，并据此设置 `ro.boot.flash.locked`。`frp` 在恢复出厂流程中被检查。

```text
bootloader → 读 devinfo → 设置 androidboot.flash.locked
           → 传参给内核 → 变成 ro.boot.flash.locked
```

## 在验证链中的位置

两者都**不在** AVB 覆盖范围。它们是状态记录，不是被验证的对象。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 解锁 bootloader | 写 `devinfo` |
| 恢复出厂 | 写 `frp` |
| 官方维修工具 | 重置状态位 |
| `fastboot oem` 命令 | 部分机型可读写 |

## 槽位与动态分区关系

独立分区，不分槽。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 解锁 bootloader | `devinfo` 标记 unlocked |
| 重新上锁 | 部分机型可复位，部分不可逆 |
| 保修检测 | 厂商读 `devinfo` 判断是否解锁过 |
| FRP 锁 | 恢复出厂后需原账号验证 |

第三条是「解锁后保修失效」的技术实现：不是法律判断，而是 `devinfo` 里的一位。

## 检测信号

| 判据 | 命令 | 说明 |
| --- | --- | --- |
| `ro.boot.flash.locked=0` | `getprop` | 已解锁 |
| `ro.boot.verifiedbootstate` 非 `green` | `getprop` | 验证异常 |
| `ro.boot.warranty_bit=1` | `getprop` | 保修标记 |
| `devinfo` 中 tampered 位 | 需 root 读分区 | 系统被改 |

```sh
adb shell 'getprop ro.boot.flash.locked'
adb shell 'getprop ro.boot.warranty_bit'
adb shell 'getprop ro.boot.verifiedbootstate'
```

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/by-name/ | grep -iE "frp|devinfo"'
adb shell 'su -c "dd if=/dev/block/by-name/devinfo bs=4096 count=1 2>/dev/null | strings | head"'
adb shell 'getprop | grep -E "ro\.boot\.(flash|warranty|verified)"'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 恢复出厂后要求原账号 | `frp` 生效 | 输入原账号，或官方渠道解锁 |
| 解锁后无法上锁 | `devinfo` 不可逆 | 部分机型需专用工具 |
| 保修被拒 | `devinfo` 标记已解锁 | 不可逆 |
| 开机提示「设备已被修改」 | tampered 位被置 | 刷回官方并重置状态位 |

## 与检测的关系

`ro.boot.flash.locked` 与 `ro.boot.verifiedbootstate` 是 Root 检测中最硬的一类判据：来源是 bootloader，用户态改不了。要伪造只能改内核或 bootloader。

这也是为什么「隐藏 Root」的第一道坎不是找 `su`，而是这两个属性——它们直接暴露「设备被解锁过」。

相关手段见 [指纹一致性与环境伪装](../02-规避手法/10-指纹一致性与环境伪装.md) 与 [Bootloader 与 TEE](../07-Bootloader与TEE/README.md)。

[AOSP 验证启动](https://source.android.com/docs/security/features/verifiedboot) · [FRP](https://source.android.com/docs/security/features/factory-reset-protection) · [下一篇：cache](23-cache.md)
