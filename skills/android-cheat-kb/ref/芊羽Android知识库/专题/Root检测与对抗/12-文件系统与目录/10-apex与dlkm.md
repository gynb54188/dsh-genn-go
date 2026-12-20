# /apex 与 dlkm

<!-- freshness -->

> **适用版本**：Android 10–17（API 29–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：APEX 自 Android 10 引入；`system_dlkm` 自 Android 12 引入。

## 作用

四个「模块化」挂载点：APEX 装框架级组件，三个 `dlkm` 装内核模块。

## 内容与格式

| 路径 | 来源 | 内容 |
| --- | --- | --- |
| `/apex/<包名>` | loop 挂载 | 已激活 APEX |
| `/system/apex/*.apex` | `system` 分区 | 预装 APEX 包 |
| `/data/apex/active/*` | `/data` | 更新安装的 APEX |
| `/system_dlkm` | `system_dlkm` 分区 | GKI 内核模块 |
| `/vendor_dlkm` | `vendor_dlkm` 分区 | 厂商内核模块 |
| `/odm_dlkm` | `odm_dlkm` 分区 | ODM 内核模块 |

APEX 内部结构：

```text
/apex/com.android.runtime/
├── bin/
├── lib64/
├── javalib/
└── apex_manifest.json
```

dlkm 内部结构：

```text
/vendor_dlkm/lib/modules/<内核版本>/
├── modules.dep
├── modules.load
└── *.ko
```

## 在启动链中的位置

`init` 在挂载 `system` 后激活 APEX（`apexd`），再启动 `zygote`；`dlkm` 模块按 `modules.load` 顺序加载。

## 在验证链中的位置

APEX 有独立签名，由 `apexd` 校验；`dlkm` 分区由 `vbmeta` 覆盖。

## 谁写入、谁更新

| 路径 | 更新方式 |
| --- | --- |
| `/apex` | Mainline 更新 |
| `/system_dlkm` | 随 OS |
| `/vendor_dlkm` | 随 OS／刷入 |

## 槽位与动态分区关系

三个 `dlkm` 位于 `super` 内，按槽位映射。

## 与 Root 的关系

| 场景 | 说明 |
| --- | --- |
| KernelSU LKM | `kernelsu.ko` 常放 `/vendor_dlkm` |
| 替换 ART | 需改 APEX，破坏签名 |
| 隐藏 | APEX 的 loop 挂载属正常，不能当异常 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| `/apex` 出现非预期包 | 侧载 APEX |
| `lsmod` 与磁盘清单不符 | 非原厂模块 |
| `/vendor_dlkm` 被 overlay | 模块叠加 |

## 查看与取证命令

```sh
adb shell 'ls /apex'
adb shell 'pm list packages --apex-only | head'
adb shell 'ls /vendor_dlkm/lib/modules/'
adb shell 'lsmod | head'
adb shell 'cat /proc/self/mountinfo | grep apex | head'
```

## 故障表现与恢复

| 现象 | 原因 |
| --- | --- |
| APEX 激活失败 | 签名或依赖问题 |
| 模块未加载 | `modules.load` 缺失该模块 |
| 内核 panic | `.ko` 与内核 ABI 不符 |

## 为什么不能把 loop 挂载当异常

`/apex/*` 本身就是 loop 挂载。检测方若把「存在 loop 设备」判为可疑，会在所有正常 Android 10+ 设备上误报。判据要精确到「挂载点路径 + 内容」。

[APEX](https://source.android.com/docs/core/ota/apex) · [GKI 模块](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [下一篇：persist、metadata、cache、config](11-persist-metadata-cache-config.md)
