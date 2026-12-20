# AVB 与验证启动

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：AVB 2.0 自 Android 8 起为强制要求；Virtual A/B 自 Android 11 普及。

十篇正文从信任根讲到恢复路径。AVB 是 Root 检测里最硬的一层：它不依赖用户态任何东西，结论由 bootloader 直接给出。

| 篇 | 内容 |
| --- | --- |
| [01](01-AVB全景与信任根.md) | 信任根、校验链、与 bootloader 的关系 |
| [02](02-vbmeta结构与签名.md) | header 字段、算法、公钥、flags |
| [03](03-描述符四类.md) | `hash`／`hashtree`／`kernel_cmdline`／`chain_partition` |
| [04](04-dm-verity与Merkle树.md) | 分块、盐、根哈希、实时校验 |
| [05](05-chained-vbmeta.md) | 分区级独立签名与 OEM 实践 |
| [06](06-rollback-index.md) | 防回滚与降级变砖 |
| [07](07-avbtool实操.md) | `info_image`／`make_vbmeta_image`／`verify_image` |
| [08](08-boot-state传播.md) | 属性来源与伪造边界 |
| [09](09-VirtualAB与snapshot.md) | COW、合并、OTA 后 Root 丢失 |
| [10](10-验证失败与恢复.md) | `green`／`yellow`／`orange` 各自处置 |

## 三条核心结论

1. **AVB 的结论无法在用户态伪造。** `ro.boot.verifiedbootstate` 由 bootloader 写入内核命令行，应用只能读。
2. **改任何被覆盖的分区都会留下状态变化。** 想保持 `green`，只能不改被覆盖的分区（Systemless、LKM）。
3. **关闭验证是可检测的。** `veritymode` 从 `enforcing` 变 `disabled`，这是比「找到 su」更硬的判据。

## 与相邻卷的关系

- 分区职责：[系统分区](../03-系统分区/README.md)
- Bootloader 与 TEE：[07](../07-Bootloader与TEE/README.md)
- 强设备校验：[08](../08-强校验与篡改/README.md)

[返回专题](../README.md) · [下一篇：AVB 全景与信任根](01-AVB全景与信任根.md)
