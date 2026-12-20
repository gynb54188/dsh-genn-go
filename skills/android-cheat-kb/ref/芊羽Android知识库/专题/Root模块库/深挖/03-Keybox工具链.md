# Keybox 工具链（OMK）

<!-- freshness -->

> **适用版本**：KeyDive v3.0.6 / AOSPGenKeyBox / docker-keybox v2.85.03　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：版本来自 `modules.lock.json` 实测；OMK 若指特定项目，以该仓库说明为准。

## 作用

「OMK」在本库按「开源 keybox 管理工具链」理解：生成、提取、校验、封装 keybox。四个环节各有工具。

## 四个环节

| 环节 | 工具 | 用途 |
| --- | --- | --- |
| 生成 | AOSPGenKeyBox | 用 AOSP 测试密钥生成结构合法的 keybox |
| 提取 | KeyDive | 从设备提取证明链 |
| 校验 | KeyboxChecker／`avbtool` | 检查结构与证书状态 |
| 分发 | docker-keybox | 容器化提供 keybox 服务 |

## keybox 结构

```xml
<Keybox>
  <DeviceID>...</DeviceID>
  <Key algorithm="ecdsa">
    <PrivateKey format="pem">...</PrivateKey>
    <CertificateChain>
      <NumberOfCertificates>3</NumberOfCertificates>
      <Certificate format="pem">...</Certificate>
      <Certificate format="pem">...</Certificate>
      <Certificate format="pem">...</Certificate>
    </CertificateChain>
  </Key>
</Keybox>
```

三个约束：

| 约束 | 说明 |
| --- | --- |
| 链长度 | 通常 3（叶 + 中间 + 根） |
| 算法 | ECDSA（多数设备） |
| 私钥匹配 | 叶证书公钥必须对应私钥 |

## 生成侧

AOSP 测试密钥生成的 keybox **只能用于本地验证**：其根不在设备信任列表内，服务端会拒绝。它的价值是「验证解析与注入链路是否通」。

## 提取侧

KeyDive 从设备读取证明链，用于分析「正常设备的链长什么样」。这条路径需要 root，且只对本机有效。

## 校验侧

```sh
# 结构
python -c "import xml.etree.ElementTree as ET; ET.parse('keybox.xml')"
# 证书
openssl x509 -in leaf.pem -noout -subject -dates
# 链
openssl verify -CAfile root.pem -untrusted mid.pem leaf.pem
```

## 分发侧

容器化 keybox 服务的用途是「多设备共享同一份证书」。这正是 [服务端聚类](../../Root检测与对抗/08-强校验与篡改/06-服务端风控与设备聚类.md) 的识别目标。

## 现实约束

| 约束 | 后果 |
| --- | --- |
| 证书会被吊销 | 生命周期有限 |
| 共享可被聚类 | 批量失效 |
| 私钥泄露 | 立即失效 |
| 无 RKP 特征 | 可被识别 |

## 结论

工具链解决「有没有」，解决不了「能活多久」。keybox 是消耗品，不是基础设施。

[返回模块库](../README.md) · [证书吊销与 keybox 生命周期](../../Root检测与对抗/07-Bootloader与TEE/06-证书吊销与keybox生命周期.md) · [TrickyStore](01-TrickyStore.md)
