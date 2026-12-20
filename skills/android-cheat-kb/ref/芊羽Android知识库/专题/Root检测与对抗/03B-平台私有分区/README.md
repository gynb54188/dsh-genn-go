# 平台私有分区

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：分区名以各平台固件为准，本篇给的是常见集合，实际以 `by-name` 输出核对。

AOSP 之外，芯片平台（高通、联发科、三星）各自定义了大量分区。十篇正文覆盖三平台的 bootloader 组、校准分区、动态分区实践与刷写链。

| 篇 | 平台 | 内容 |
| --- | --- | --- |
| [01](01-高通bootloader组.md) | 高通 | `xbl`／`abl`／`tz`／`hyp`／`rpm`／`pmic` 等 |
| [02](02-高通校准与安全分区.md) | 高通 | `modemst`／`fsg`／`devinfo`／`secdata` |
| [03](03-高通动态分区实践.md) | 高通 | `super` 组、`lpdump` 实测 |
| [04](04-联发科分区组.md) | 联发科 | `preloader`／`lk`／`md1img`／`nvram` 等 |
| [05](05-联发科刷写与救砖.md) | 联发科 | SP Flash Tool、依赖顺序 |
| [06](06-三星分区组.md) | 三星 | `param`／`up_param`／`steady`／`spu` 等 |
| [07](07-三星刷写链.md) | 三星 | Odin／Heimdall、`.tar.md5` |
| [08](08-三星AVB与Knox.md) | 三星 | `vbmeta` 链、Knox 熔断 |
| [09](09-跨平台对照表.md) | 三平台 | 同一功能的落点差异 |
| [10](10-分区布局采集.md) | 通用 | `by-name`、`lpdump`、`payload.bin` |

## 使用前提

平台私有分区的名字与用途**必须实测**。本篇给出的名称来自公开固件与 AOSP／平台文档，但不同 OEM、不同代际会有增删。

采集命令：

```sh
adb shell sh tools/dump_partition_layout.sh > layout.json
```

或解 OTA 包：

```sh
python tools/parse_payload.py payload.bin
```

无法实测的条目在本卷标 `文档未记载`。

[返回专题](../README.md) · [下一篇：高通 bootloader 组](01-高通bootloader组.md)
