# product 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`product` 自 Android 9 引入（Treble 细化），Android 10 起普遍存在。

## 作用

`product` 装「产品线专属」的模块：同一 OEM 的不同机型、不同销售区域的差异内容。它与 `vendor`（硬件适配）和 `system_ext`（OEM 系统级）分工明确：

| 分区 | 差异化维度 |
| --- | --- |
| `system` | AOSP 通用 |
| `system_ext` | OEM 系统级 |
| `product` | 产品线与区域 |
| `vendor` | 硬件平台 |

## 内容与格式

| 路径 | 内容 |
| --- | --- |
| `/product/app/` | 预装应用（运营商定制、区域应用） |
| `/product/priv-app/` | 特权预装应用 |
| `/product/overlay/` | RRO 资源叠加包 |
| `/product/etc/` | 配置、权限白名单 |
| `/product/lib`、`lib64` | 产品专属库 |

```sh
adb shell 'ls /product/app | head'
adb shell 'ls /product/overlay'
adb shell 'cmd overlay list | head'
```

`overlay` 是 RRO（Runtime Resource Overlay），用于在不改 `system` 的前提下替换资源（图标、字符串、布尔配置）。

## 在启动链中的位置

与 `system` 同时挂载。RRO 在 `system_server` 启动后被 `OverlayManagerService` 应用。

## 在验证链中的位置

`vbmeta` 用 `hashtree` 覆盖；部分机型由 `vbmeta_system` 覆盖。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写（按销售区域预装） |
| OTA | 随系统更新 |
| `fastbootd` | 逻辑分区刷写 |

## 槽位与动态分区关系

位于 `super` 内，A/B 设备为 `product_a`／`product_b`。

```sh
adb shell 'ls -l /dev/block/mapper/ | grep product'
```

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 模块叠加 | 可 overlay 到 `/product` |
| 预装应用卸载 | 用户可禁用，但包仍在列表 |
| RRO 替换 | 可改外观，不改代码 |

对隐藏而言，`product` 的价值在于：某些检测组件以「区域预装应用」形式存在，卸载后包名仍可在 `pm list packages -u` 中查到。

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/product` 出现 overlay | 模块叠加 |
| 预装应用被替换 | 签名与基线不符 |
| RRO 数量异常 | 与同机型对比 |

```sh
adb shell 'cat /proc/self/mountinfo | grep product'
adb shell 'cmd overlay list --user 0 | wc -l'
```

## 查看与取证命令

```sh
adb shell 'getprop ro.product.build.fingerprint'
adb shell 'pm list packages -s | wc -l'
adb shell 'ls -la /product/etc/permissions/'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 预装应用崩溃 | 与 `system` 版本错配 | 刷回官方 |
| 主题/图标异常 | RRO 冲突 | 禁用相关 overlay |
| 开机慢 | overlay 过多 | 清理非必要 RRO |

## 与 OEM 差异的关系

`product` 是 OEM 差异最集中的地方：同一 OEM 的国行、国际版、运营商版，`system` 几乎相同，`product` 差异明显。因此做机型对比时应优先比 `system`，做区域对比时应优先比 `product`。

各品牌的具体差异见 [OEM 与 ROM 差异](../10-OEM与ROM差异/README.md)。

[AOSP 分区：product](https://source.android.com/docs/core/architecture/partitions) · [RRO](https://source.android.com/docs/core/architecture/rros) · [下一篇：system_dlkm](10-system_dlkm.md)
