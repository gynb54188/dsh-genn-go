# RKP 远程密钥配置

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：RKP 自 Android 12 起为推荐方案，部分机型仍用工厂预置密钥。

## 作用

RKP（Remote Key Provisioning）让设备在出厂后向 Google 申请**设备唯一**的证明密钥，而不是共用同一批工厂密钥。

对检测的意义：**RKP 让「共享 keybox」可被识别**。

## 内容与格式

| 方案 | 密钥来源 | 唯一性 |
| --- | --- | --- |
| 工厂预置 | 出厂烧写 | 批次共享 |
| RKP | 运行时向服务申请 | 设备唯一 |

```sh
adb shell 'getprop ro.boot.rkp 2>/dev/null'
adb shell 'dumpsys keystore | grep -i rkp'
```

## 在启动链中的位置

首次联网时申请，之后持久化在 TEE 存储。

## 在验证链中的位置

RKP 证书链的根是 Google 的 RKP 根，服务端可据此判断「是否设备唯一」。

## 谁写入、谁更新

Google 服务 + TEE。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 场景 | RKP 状态 |
| --- | --- |
| 正常设备 | 有唯一密钥 |
| 共享 keybox | 无 RKP 特征 |
| 伪造 keybox | 证书可被聚类 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| 证书链无 RKP 特征 | 可能共享 |
| 同证书多设备 | 聚类命中 |
| 证明扩展字段异常 | 伪造 |

## 查看与取证命令

设备侧难以直接验证，需服务端解析证书链。参考 [RKP 文档](https://source.android.com/docs/core/ota/modular-system/remote-key-provisioning)。

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 首次开机无网络 | RKP 未申请 | 联网后重试 |
| 证明失败 | RKP 状态异常 | 恢复出厂 |

## 结论

RKP 是「反共享 keybox」的机制基础。它不阻止单台设备伪造，但让「一批设备共用一份证书」在统计上暴露。

[返回 BL/TEE 卷](README.md) · [RKP 官方文档](https://source.android.com/docs/core/ota/modular-system/remote-key-provisioning) · [下一篇：证明字段逐项解读](05-证明字段逐项解读.md)
