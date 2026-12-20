# 隐藏 Root 授权面

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：各框架的授权记录位置不同，清除方式不同。

## 作用

「授权」是 Root 的存在证据：谁被允许提权、什么时候提的。检测方若能看到授权记录，等于直接确认 Root。

## 内容与格式

| 框架 | 授权存储 | 位置 |
| --- | --- | --- |
| Magisk | SQLite | `/data/adb/magisk.db` |
| KernelSU | 配置 | `/data/adb/ksu/` 内数据库 |
| APatch | 配置 | `/data/adb/ap/` 内 |
| SuperSU（历史） | 数据库 | `/data/data/eu.chainfire.supersu/` |

```sh
adb shell 'su -c "ls -la /data/adb/magisk.db"'
adb shell 'su -c "sqlite3 /data/adb/magisk.db \".tables\"" 2>/dev/null'
```

Magisk 的 `magisk.db` 含 `policies` 表（授权记录）与 `denylist` 表。

## 在启动链中的位置

授权在运行期发生，记录持久化在 `/data`。

## 在验证链中的位置

与 AVB 无关。

## 谁写入、谁更新

| 动作 | 写入 |
| --- | --- |
| 授权应用 | `magiskd` 写 `policies` |
| 撤销授权 | 同上 |
| 加入 DenyList | 写 `denylist` |

## 槽位与动态分区关系

无关。

## 与 Root 的关系

### 授权记录的可观测性

普通应用读不到 `/data/adb`（权限 + SELinux）。但以下角色能读：

| 角色 | 能否读 |
| --- | --- |
| 普通应用 | 否 |
| shell | 否（除非 DenyList 未覆盖） |
| Root 进程 | 是 |
| 系统签名应用 | 部分 |

所以「授权面」对普通检测方的价值有限——除非检测方本身有 root 或系统权限。

### 减少暴露的做法

| 做法 | 效果 |
| --- | --- |
| 只授权必要应用 | 减少 `policies` 条目 |
| 用临时授权（部分框架支持） | 用完即撤 |
| 隐藏 `/data/adb` | 见 [隐藏内核模块](09-隐藏内核模块.md) |
| 避免长期授权检测类应用 | 减少被反查风险 |

## 检测信号

| 判据 | 强度 | 说明 |
| --- | --- | --- |
| `/data/adb/magisk.db` 存在 | 高 | 需读权限 |
| `policies` 表非空 | 高 | 需 root |
| 授权弹窗出现 | 中 | 行为侧 |

## 查看与取证命令

```sh
adb shell 'su -c "sqlite3 /data/adb/magisk.db \"select * from policies;\""'
adb shell 'su -c "ls -la /data/adb/"'
adb shell 'su -c "magisk --denylist ls"'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 应用反复请求授权 | 未持久化 | 检查 `magisk.db` 权限 |
| 授权后仍无权限 | SELinux 拒绝 | 查 `avc` 日志 |
| 数据库损坏 | 异常断电 | 删除后重新授权 |

## 与其他隐藏面的关系

| 面 | 是否影响授权面 |
| --- | --- |
| 包名隐藏 | 无关 |
| 挂载隔离 | 使目标进程看不到 |
| 属性隐藏 | 无关 |
| 内核隐藏 | 使所有非授权进程看不到 |

授权面基本靠「挂载隔离 + 内核隐藏」覆盖，单独处理意义不大。

[返回隐藏 Root](README.md) · [DenyList 与 Zygisk 隐藏](../02-规避手法/01-DenyList与Zygisk隐藏.md) · [下一篇：隐藏挂载与命名空间](04-隐藏挂载与命名空间.md)

[Magisk 技术细节](https://topjohnwu.github.io/Magisk/details.html) · [AOSP SELinux](https://source.android.com/docs/security/features/selinux)
