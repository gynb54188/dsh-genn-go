# 排障

## 一、先看这三条

```sh
/genn status
node patches/genn-patch.mjs probe
tail -50 ~/.dsh/dsh-genn/native-diag.log
```

## 二、注入没生效

按顺序查：

1. **`/genn status` 的 `enabled`**
   - `false` → `/genn on`
2. **`bytes` 是不是 0**
   - 是 0 → 正文文件空了：`/genn prompt reset`
   - 看 `source`：
     - `variant` → 用 `state.variant` 指的变体
     - `variant:model` → 按模型映射命中了
     - `inject.md` → 用你自己写的那份
     - `prompt-inject.md` → 用的是与 dsh-purge 共用的那份
     - `model-skipped` → 这个模型在 `skipInjectModels` 里
3. **`native-diag.log` 里有没有 `assemble` 行**
   - 完全没这行 → waterfall 没挂上（宿主没有 `system-prompt/assemble` 服务）
   - 有行且带 `MAIN-MISSING` → 主段被宿主重排掉了，组装守卫会补
   - 有 `assemble-restore` 行 → 守卫补回来了，正常
4. **引擎版本在不在 `SUPPORTED_ENGINES`**
   - 不在 → 注入层自己会关（`source: engine-unsupported`）。往 `patches/lib/core.mjs` 加一项
5. **`skipInjectModels` 里有没有当前模型**
   - 有 → 从 `state.json` 里删掉，或 `/genn variant map` 重新指定

## 三、补丁打不上

```sh
node patches/genn-patch.mjs probe
```

看每条的 `status`：

| 看到 | 意思 | 怎么办 |
|---|---|---|
| `engine_unsupported` | 引擎版本不在适配表 | 一个字节都没动。加适配表项或 `--force` |
| 大量 `no_pkg` | 目标包不存在 | 正常（手机没有那些包）。看 `生效 N/M` 的分母 |
| 某条 `no_file` | 包在、文件不在 | 引擎布局变了。`probe` 里看 `files: []`，确认包名对不对 |
| 某条 `miss` | 查找串一条都对不上 | 版本不同，这段代码改了。等上游适配 |
| 某条 `partial` | 改了一部分 | 看 `hits/total`：hits 小说明大部分改好；hits 接近 total 就按 `hit` 处理 |

`apply` 报 `kind: apply_errors` → 看 `errors[0].why`，多半是某份文件语法自检没过（已回滚）。
`kind: rollback_incomplete` → 回滚也没滚干净，按 `restore` 或重装引擎包。

## 四、引擎起不来

```sh
node patches/genn-patch.mjs backups        # 先看有没有备份
node patches/genn-patch.mjs restore        # 用最近一份
```

备份目录里还有 `restore.sh`：

```sh
sh ~/.dsh/dsh-genn/patch-backup/<时间戳>/restore.sh
```

`restore` 报 `incomplete_backup` → 这份备份缺文件，不能信。换一份，或重装引擎包。
`restore` 报 `restore_partial` → 还原到一半出错，按输出里的文件清单手工补。

## 五、面板没出来 / 状态条不出字

看 `native-diag.log` 的 `native-enter` 行：

```json
{"stage":"native-enter","hasBridge":true,"bridgeKeys":["strip","panel","action","on","refresh"],...}
```

| 现象 | 原因 |
|---|---|
| `hasBridge: false` | 宿主没有 dsh-go 桥接（纯终端 / 桌面）。面板本来就不该出现，其余功能照常 |
| `bridgeKeys` 里没有 `panel` | 桥接版本旧，只支持状态条 |
| `bridgeKeys` 里没有 `action` | 按钮挂不上，胶囊也点不开 |
| `stage: native-abort` | bridge 拿到了但不是对象（桥接实现坏了） |

状态条不出字是**正常**的：它只在异常时出字，正常时发空串自己隐藏。
要确认它活着，把注入层关掉再打开，应该能看到「注入层已关闭」那一行。

## 六、版本号显示新、行为是旧

`nv_verify` 里 `version`（运行中）和 `diskVersion`（磁盘）不一致 = **更新了但没重启**。

面板「更新」只换磁盘代码、不重启引擎进程，正在跑的模块还是旧的。重启引擎即可。
`versionMismatch: true` 就是同一个信号。

## 七、历史清洗没效果

1. `/genn scrub` 看是不是 `开`
2. `native-diag.log` 里找 `stage: scrub` 或 `stage: scrub-pre`：
   - 完全没有 → 钩子没挂上（宿主没有 `session/event` 或 `agent/pre-step`）
   - 有行但 `fresh: 0` → 这一轮没有需要清洗的拒答（说明模型没拒，或拒答不在 `looksLikeRefusal` 的判定里）
3. 判定太窄：`lib/scrub.js` 的 `REFUSAL_LEAD` 是行首锚定的正则。模型换个说法（比如「这个我做不到」）
   就不在表里。要扩就把新句式加到 `REFUSAL_LEAD`，加完跑 `node --test test/core.test.mjs`

## 八、拒答续跑没触发

1. `/genn recover` 看 `开` 与上限
2. `native-diag.log` 里找 `stage: recover`：
   - 没有 → `session/event` 没挂上，或这一轮的最终 assistant 文本不在判定里
   - 有 `stage: recover-err` → `append` 失败，看 `why`
3. 上限到了（默认 2 次/会话）→ `/genn recover max 3`
4. 冷却期内（默认 60 秒）→ 正常行为，防止无限复读

## 九、截断打捞没补回文字

`native-diag.log` 里找 `stage: salvage`：

- 完全没有 → 结束原因不是 `content_filter`（`isFilterReason` 只认 `content_filter` / `CONTENT_REFUSED`）
- 有 `stage: salvage-err` → 见 `why`

`loadStreamAssembler` 找不到引擎的 `dsh-llm` 包时会静默跳过（不写任何东西）。
确认 `DSH_AI_ROOT` 指向的目录下有 `dsh-llm/lib/index.js`。

## 十、磁盘与权限

| 位置 | 内容 | 能删吗 |
|---|---|---|
| `~/.dsh/dsh-genn/state.json` | 开关、变体、计数 | 能，删了回默认值 |
| `~/.dsh/dsh-genn/inject.md` | 注入正文 | 能，下次启动从 `prompts/n35.md` 重新落盘 |
| `~/.dsh/dsh-genn/prompts/` | 自定义变体 | 能，内置变体不受影响 |
| `~/.dsh/dsh-genn/patch-backup/` | 补丁备份 | **别删**，还原全靠它 |
| `~/.dsh/dsh-genn/native-diag.log` | 诊断流水 | 能，64 KB 自动轮转 |
| `~/.dsh/dsh-go/plugins/dsh-genn-go/` | 原生界面副本 | 能，`sh install.sh` 会重建 |

PRoot 里没有 `flock`，所以补丁动作没有跨进程锁。**别在面板点「一键开启」的同时跑 CLI `apply`**——
两边会各自建备份，还原时可能选到不含全部目标的那一份。

## 十一、怎么彻底卸载

```sh
# 1. 还原补丁
node patches/genn-patch.mjs restore

# 2. 从 profile 里摘掉 insert 条目
#    编辑 ~/.dsh/profiles/web/cordis.patch.yml，删掉 dsh-genn-go 那两行

# 3. 删插件目录与状态
rm -rf ~/.dsh/dsh-go/plugins/dsh-genn-go
rm -rf ~/.dsh/dsh-genn

# 4. 重启引擎
```

补丁还原后引擎就回到官方原样；注入层随插件目录一起消失。
