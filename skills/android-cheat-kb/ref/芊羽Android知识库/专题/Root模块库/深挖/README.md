# 深挖

<!-- freshness -->

> **适用版本**：各篇头部标注　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：版本以 `modules.lock.json` 为准。

12 篇：对关键模块做「能力 / 配置 / 验证 / 边界」四段式拆解。目录表见 [模块库首页](../README.md)。

| 篇 | 模块 | 版本 | 核心问题 |
| --- | --- | --- | --- |
| [01](01-TrickyStore.md) | TrickyStore | 1.4.1 | 修证明链，不隐藏 Root |
| [02](02-TEE远程证明链路.md) | TEE RS | — | 证明链六段，模块只能影响第一段 |
| [03](03-Keybox工具链.md) | Keybox 工具 | 多版本 | 生成／提取／校验／分发 |
| [04](04-Zygisk-Next.md) | Zygisk Next | v1.5.3 | 注入与自身隐藏 |
| [05](05-PlayIntegrityFork.md) | PlayIntegrityFork | v19 | 指纹一致性 |
| [06](06-Hide-My-Applist.md) | HMA | v3.8.3 | 包列表拦截与盲区 |
| [07](07-SUSFS.md) | SUSFS | 1.5.1 | 内核级五维隐藏 |
| [08](08-Magisk.md) | Magisk | v31.1 | Systemless 与 DenyList |
| [09](09-KernelSU与KernelSU-Next.md) | KernelSU 系 | v3.3.1／v3.4.2 | 内核态授权 |
| [10](10-LSPosed与libxposed.md) | LSPosed | v1.9.2 | 作用域与两套 API |
| [11](11-APatch与KernelPatch.md) | APatch | 11289 | 运行时内核补丁 |
| [12](12-检测类工具.md) | 检测工具 | 多版本 | 现成基线与判据清单 |

## 阅读顺序

```text
先看 02（链路）→ 明白哪一段能改
再看 01／05（证明与指纹）→ 覆盖远程判据
再看 04／06／07（注入、列表、内核）→ 覆盖本地痕迹
最后看 08–11（框架）→ 选底座
```

[返回模块库](../README.md) · [Root 检测与对抗](../../Root检测与对抗/README.md)
