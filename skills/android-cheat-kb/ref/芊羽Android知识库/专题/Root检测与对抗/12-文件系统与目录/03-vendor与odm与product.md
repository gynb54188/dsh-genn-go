# vendor、odm 与 product

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：`/odm` 为可选挂载点；`/product` 自 Android 9 起存在。

## 作用

三个厂商侧挂载点，各自负责不同的定制层：

| 路径 | 负责 | 维护方 |
| --- | --- | --- |
| `/vendor` | 硬件适配、HAL 实现、固件 | SoC 厂商 + OEM |
| `/odm` | 板级定制、ODM HAL | ODM |
| `/product` | 产品线、区域差异、预装应用 | OEM 产品线 |

## 内容与格式

`/vendor`：

| 路径 | 内容 |
| --- | --- |
| `/vendor/bin/hw` | HAL 服务可执行文件 |
| `/vendor/lib64/hw` | HAL 实现库 |
| `/vendor/etc/vintf` | `manifest.xml`、`compatibility_matrix.xml` |
| `/vendor/etc/init` | vendor `init` 脚本 |
| `/vendor/firmware` | 固件文件 |
| `/vendor/build.prop` | vendor 属性 |

`/odm`：结构与 `/vendor` 类似，规模更小。

`/product`：

| 路径 | 内容 |
| --- | --- |
| `/product/app`、`priv-app` | 产品预装应用 |
| `/product/overlay` | RRO 资源叠加 |
| `/product/etc` | 配置与权限 |
| `/product/lib`、`lib64` | 产品库 |

## 在启动链中的位置

`init` 第一阶段挂载，随后按 `/vendor/etc/init`、`/odm/etc/init` 启动 HAL 服务。

## 在验证链中的位置

由 `vbmeta` 或 `vbmeta_vendor` 的 `hashtree` 覆盖。

## 谁写入、谁更新

只读；随 OTA 更新。

## 槽位与动态分区关系

均在 `super` 内（`vendor_a`、`product_a`、`odm_a` 等）。

## 与 Root 的关系

| 路径 | 说明 |
| --- | --- |
| `/vendor` 出现 overlay | 模块叠加 |
| `/vendor/bin/hw` 被替换 | 高风险，可绕过硬件校验 |
| `/product/overlay` 被改 | 资源级修改 |

## 检测信号

| 判据 | 权重 |
| --- | --- |
| `/vendor` 被 overlay | 高 |
| `ro.vendor.build.fingerprint` 与系统不符 | 中高 |
| `/product` 多出预装应用 | 中 |

## 查看与取证命令

```sh
adb shell 'ls /vendor/bin/hw | head'
adb shell 'cat /vendor/etc/vintf/manifest.xml | head -20'
adb shell 'ls /product/overlay'
adb shell 'getprop ro.vendor.build.fingerprint'
```

## 故障表现与恢复

| 现象 | 原因 |
| --- | --- |
| 相机/指纹失效 | HAL 缺失或版本错 |
| 无法开机 | VINTF 不兼容 |
| 主题异常 | RRO 冲突 |

[VINTF](https://source.android.com/docs/core/architecture/vintf) · [RRO](https://source.android.com/docs/core/architecture/rros) · [下一篇：data](04-data.md)
