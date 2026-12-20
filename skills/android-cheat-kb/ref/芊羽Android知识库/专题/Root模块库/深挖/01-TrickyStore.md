# TrickyStore（TS）

<!-- freshness -->

> **适用版本**：TrickyStore 1.4.1　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：配置路径与文件名随版本变化，以模块自带说明为准。

## 作用

TrickyStore 解决「证明链不可信」问题：它让 Keystore 在生成证明时使用指定的 keybox 证书链，从而让远程校验看到一条结构完整、根可信的链。

**它不隐藏 Root，只修证明。**

## 能力与边界

| 能做 | 不能做 |
| --- | --- |
| 用指定 keybox 出具证明 | 消除 `/data/adb` 痕迹 |
| 按包名限定生效范围 | 绕过证书吊销 |
| 覆盖安全补丁级别字段 | 改变 `ro.boot.flash.locked` |

## 配置

```sh
adb shell 'su -c "ls -la /data/adb/tricky_store/"'
# keybox.xml       证书链与私钥
# target.txt       生效包名
# security_patch.txt  补丁级别覆盖（部分版本）
```

`target.txt`：

```text
com.example.target
com.example.payment
```

只列需要远程判据的应用。全量生效会放大副作用。

## 生效验证

```sh
# 目标进程内是否加载了替换逻辑
adb shell 'pid=$(pidof com.example.target)
nsenter -t $pid -m -- cat /proc/self/maps | grep -iE "tricky|keystore"'
```

有命中 = 在该进程内生效；无命中 = 被 DenyList 隔离掉了。

## 与 DenyList 的冲突

这是最常见的失败模式：

```text
DenyList 隔离目标进程
    ↓ 该进程看不到模块挂载
TrickyStore 的替换随之失效
    ↓ 证明链回到系统默认
远程判据失败
```

处理：把目标从 DenyList 移出，改用 Shamiko 白名单模式，或让两者作用于不同应用。

## 与 keybox 的关系

| 项 | 说明 |
| --- | --- |
| keybox 来源 | 自行准备（不可公开分发） |
| 证书有效期 | 由证书本身决定 |
| 吊销风险 | 共享即可能被聚类／吊销 |
| 替换 | 换 `keybox.xml` 后重启目标应用 |

## 故障表现

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 判据无变化 | 未在 `target.txt` | 加入包名 |
| 判据反而变差 | 与 DenyList 冲突 | 移出 DenyList |
| 部分应用崩溃 | 该应用对密钥有额外校验 | 从 `target.txt` 移除 |
| 更新后失效 | 配置路径变化 | 查模块说明 |

## 与其他模块的配合

| 模块 | 关系 |
| --- | --- |
| PlayIntegrityFork | 修属性指纹，与本模块互补 |
| Zygisk Next | 提供注入与隐藏 |
| SUSFS | 隐藏本地痕迹 |

三者组合覆盖「本地隐藏 + 属性一致 + 证明链」三条线。

[TrickyStore](https://github.com/5ec1cff/TrickyStore) · [完整性修复与 Keybox 配置](../../Root检测与对抗/02-规避手法/05-完整性修复与Keybox配置.md) · [TEE 远程证明链路](02-TEE远程证明链路.md)
