---
name: dsh-genn-check
description: 检查 dsh-genn-go 的安装状态——注入层开关与正文来源、补丁层逐条状态、引擎版本适配、备份完整性、回复层三机制开关。当用户问「破甲生效了吗 / 补丁打没打上 / 注入层怎么没反应 / 引擎版本适不适配 / 怎么还原」时使用。
---

# dsh-genn-go 状态检查

这个技能只做一件事：把「现在到底生效了什么」查清楚，不猜。

## 一条命令看全貌

```sh
node "$DSH_HOME/dsh-go/plugins/dsh-genn-go/patches/genn-patch.mjs" probe
```

输出三行关键信息：

- `引擎包：<路径>` —— 探测到的 `@deepseek-ai` 目录
- `引擎版本：X ✅ 已适配` 或 `⚠️ 不在适配表`
- `生效：N/M（分母不含 no_pkg 与反向补丁）`

逐条状态在后面。判断健康只看 `applied` 的数量。

## 状态词怎么读

| 状态 | 含义 | 该怎么办 |
|---|---|---|
| `applied` | 该改的都改了 | 不用管 |
| `hit` | 查找串还在，能打没打 | 打补丁 |
| `partial` | 改了一部分（**没改全**） | 看 `hits/total`：hits 小说明大部分改好；hits 接近 total 就按 `hit` 处理 |
| `miss` | 一条都对不上 | 版本不同，这段代码不在了 |
| `no_pkg` | 目标包手机上根本没有 | 正常，不是移植失败 |
| `no_file` | 包在、文件不在 | 引擎布局变了，看是否需要更新适配 |
| `reverse` | 反向补丁（把引擎还原成官方原样） | 不计入分母，不用管 |

## 注入层没生效时的排查顺序

1. `/genn status` —— 看 `enabled`、`bytes`、`source`
   - `enabled: false` → `/genn on`
   - `bytes: 0` → 正文文件空了，`/genn prompt reset`
   - `source: model-skipped` → 这个模型在 `skipInjectModels` 里
2. 看 `$DSH_HOME/dsh-genn/native-diag.log` 里的 `assemble` 行：
   - 有 `MAIN-MISSING` → 主段被宿主重排掉了，组装守卫会补；连补都没补说明守卫没装上
   - 完全没有 `assemble` 行 → waterfall 没挂上（宿主没有 `system-prompt/assemble`）
3. 确认引擎版本在 `SUPPORTED_ENGINES` 里——表外版本注入层也会自己关掉

## 补丁打不上

```sh
node patches/genn-patch.mjs probe            # 先看命中情况
node patches/genn-patch.mjs apply --dry      # 预演，看会改哪些文件
```

`apply` 被拒（`kind: engine_unsupported`）说明引擎版本不在适配表——一个字节都没动，注入层不受影响。

要强行试：

```sh
DSH_AI_ROOT=/path/to/@deepseek-ai node patches/genn-patch.mjs probe
node patches/genn-patch.mjs apply --force
```

先 `probe` 看命中率，别直接 `apply`。

## 还原

```sh
node patches/genn-patch.mjs backups      # 列备份（含缺文件告警）
node patches/genn-patch.mjs restore      # 用最近一份
node patches/genn-patch.mjs restore --backup <目录>
```

备份目录里还有 `restore.sh`，可以直接 `sh restore.sh`。
备份缺文件时 `restore` 会拒（`kind: incomplete_backup`）——那说明这份备份不能信，换一份或重装引擎包。

## 版本号显示新、行为是旧

`nv_verify` 里 `version` 和 `diskVersion` 不一致就是「更新了但没重启」。面板「更新」只换磁盘代码、
不重启引擎进程，正在跑的模块还是旧的。重启引擎即可。

## 面板没出来

看 `native-diag.log` 的 `native-enter` 行：

- `hasBridge: false` → 宿主没有 dsh-go 桥接（纯终端/桌面），面板本来就不该出现，其余功能照常
- `hasBridge: true` 但 `bridgeKeys` 里没有 `panel` / `action` → 桥接版本旧，只支持状态条

## 不要做的事

- 别在面板打补丁的同时跑 CLI `apply`——面板与 CLI 走的是同一个备份目录，并发会互相盖备份
- 别手动删 `dsh-genn/patch-backup/` 里的 `manifest.json`——`restore` 靠它校验完整性
- 别把 `dsh-genn/inject.md` 和 `prompt-inject.md` 写成两份不同内容——前者优先，后者会被忽略
