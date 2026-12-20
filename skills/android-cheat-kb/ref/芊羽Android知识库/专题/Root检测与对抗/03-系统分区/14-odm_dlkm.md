# odm_dlkm 分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`odm_dlkm` 为可选分区，随 ODM 定制存在。

## 作用

`odm_dlkm` 装 ODM 侧内核模块。分离的意义与 `vendor_dlkm` 相同：让板级驱动能独立更新，不必重刷 `odm`。

## 内容与格式

ext4，挂载到 `/odm_dlkm`：

```text
/odm_dlkm
└── lib/modules/
    └── <内核版本>/
        ├── modules.dep
        ├── modules.load
        └── *.ko
```

```sh
adb shell 'ls /odm_dlkm/lib/modules/ 2>/dev/null'
adb shell 'mount | grep odm_dlkm'
```

多数零售机型没有该分区（内容合并在 `vendor_dlkm` 或 `odm`）。存在时通常只有一两个板级模块。

## 在启动链中的位置

与 `vendor_dlkm` 同一阶段加载。`modules.load` 的加载顺序会影响依赖关系，ODM 模块通常排在厂商模块之后。

## 在验证链中的位置

由 `vbmeta` 或 `vbmeta_vendor` 覆盖。

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 出厂 | 烧写 |
| OTA | 随系统更新 |

## 槽位与动态分区关系

若存在，位于 `super` 内，A/B 设备为 `odm_dlkm_a`／`odm_dlkm_b`。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| 放置 Root LKM | 不推荐，惯例是 `vendor_dlkm` |
| 隐藏内核模块 | 需内核支持，与分区位置无关 |
| 检测面 | 与 `vendor_dlkm` 相同 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `lsmod` 与磁盘清单不一致 | 见 `vendor_dlkm` 的对比脚本 |
| `/odm_dlkm` 出现 overlay | 异常 |

## 查看与取证命令

```sh
adb shell 'ls -l /dev/block/mapper/ | grep odm_dlkm'
adb shell 'ls /odm_dlkm/lib/modules/*/ 2>/dev/null'
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 板级功能异常 | 模块缺失 | 刷回官方 |
| 内核崩溃 | 模块 ABI 不符 | 删除或刷回 |

## 小结

`odm_dlkm` 在零售机上不常见，做通用结论时不必依赖它。判断「内核模块在哪个分区」的正确方法是读 `lpdump` 或 `ls /dev/block/mapper/`，而不是按命名猜。

[AOSP GKI 模块分区](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [分区总览](https://source.android.com/docs/core/architecture/partitions) · [下一篇：super](15-super.md)
