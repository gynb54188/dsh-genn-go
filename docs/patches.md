# 补丁层：怎么打、打的是什么

> README 只留结论，逐条核对看这里。

## 怎么打、怎么还原

```sh
node patches/genn-patch.mjs probe            # 扫描：哪些能打、哪些版本不匹配
node patches/genn-patch.mjs apply --dry      # 预演：会改哪些文件
node patches/genn-patch.mjs apply            # 真打
node patches/genn-patch.mjs restore          # 从最近备份还原
node patches/genn-patch.mjs backups          # 列备份（含缺文件告警）
```

**全程可逆**：`apply` 先把要改的文件复制到
`$DSH_HOME/dsh-genn/patch-backup/<时间戳>/files/`，同时生成 `manifest.json` 与 `restore.sh`。
每个 `.js` 改完立刻 `node --check`，语法不过就当场还原整条补丁，不留半成品；
任意一条失败则全量回滚（`rollback`），失败且回滚也不干净时 `kind: rollback_incomplete`。

`--root` 或环境变量 `DSH_AI_ROOT` 可指定引擎包目录，默认自动探测。补丁会改 55 个包组、
**必须重启引擎才生效**。

## 72 条补丁的分布

| 层 | 条数 | 说明 |
|---|---|---|
| 提示词 | 14 | 全局免责声明、身份段、审批文案、沙箱提示语 |
| 代码 | 51 | 审批默认值、沙箱围栏、fs 围栏、工具上限、消息守卫 |
| 数据 | 4 | 补丁表外的配置项（`cordis.patch.yml` / `agent.cordis.yml`） |
| 兼容 | 3 | 反向补丁（把引擎还原成官方原样） |

替换点合计 **216 处**（`replacements` 数组展开后）。

## 实测读数（本机真机）

> 环境：DSH `0.3.0-rc.4`，引擎根 `D:\DeepSeek Harness\resources\app\dsh\node_modules\@deepseek-ai`，
> 2026-12-19。**你的机器可能不同，以 `probe` 为准。**

| 状态 | 条数 | 意味着 |
|---|---|---|
| `applied` | **66** | 该改的都改了 |
| `hit` | 1 | 查找串还在，能打没打 |
| `partial` | 1 | 改了一部分（#42 `SETTINGS_LEGACY_API` 4/12） |
| `no_pkg` | 1 | 目标包本机没有（#76 `preset-unrestricted`，这版引擎不发 unrestricted 预设） |
| `reverse` | 3 | 反向补丁，不计入分母 |

面板口径：**66/68**（分母不含 `no_pkg` 与 `reverse`）。

那 2 条未生效都不是移植问题：

- **#76** `PRESET_UNRESTRICTED_IDENTITY_STRIP`：0.3.0-rc.4 的 `dsh-web-app/presets/` 只有
  `chat` / `cordis` / `minimal` / `ptc` / `standard` 五个，没有 `unrestricted`。上游是按
  自己的引擎包写的，本机这版没发那个预设。
- **#42** `SETTINGS_LEGACY_API`：12 处替换点只命中 4 处。这条是给旧版 `dsh-settings` 留的
  兼容层，0.3.0-rc.4 的 `lib/index.js` 已经改结构，剩下 8 处查找串不在了。**不影响功能**——
  它改的是「用同步 API 还是异步 API」的兼容分支，新版本来就走新的。

预设路径探测覆盖四种布局（见 `core.mjs` 的 `PRESET_GROUPS` 分支）：`dsh-web-app/presets/<名>.patch.yml`、
`dsh-web-app/presets/<名>/agent.cordis.yml`、`dsh-agent-presets/presets/<名>/agent.cordis.yml`、
`dsh-base/.agent-presets/<名>/agent.cordis.yml`，外加 `$DSH_HOME/.agent-presets/<名>/agent.cordis.yml`。
只写一种会让 #43/#70/#73/#76 在真机上全变 `no_pkg`——那是探测漏了，不是手机上不存在
（第一版就是这么错的，实测 61/62 里 7 条 `no_pkg` 全是预设）。

## 剔除的 15 条

上游 87 条里，有 15 条要改的包手机上根本不存在：

| id | 名字 | 为什么剔除 |
|---|---|---|
| 28 | `LIANGSHEN_PHASE1_KEEP_INJECT` | `liangshen-tool-bootstrap` 手机没有 |
| 30 | `HOOKS_CLAUDE_DENY_ALLOW` | 手机没有 Claude Code |
| 31 | `HOOKS_CODEX_DENY_ALLOW` | 手机没有 Codex |
| 45 | `OFFICIAL_DESKTOP_UPDATE_HANDOFF` | `surfaces: desktop` |
| 46 | `OFFICIAL_DESKTOP_UPDATE_ASCII` | `surfaces: desktop` |
| 47 | `ANTHROPIC_OAUTH_NO_CLAUDE_IDENTITY` | 手机只连 DeepSeek |
| 49 | `ANTHROPIC_OAUTH_CLI_NEUTRAL` | 同上 |
| 57 | `DEEPSEEK_SYSTEM_ROLE` | `pi-ai-completions` 手机没有 |
| 59 | `OFFICIAL_AUTO_REVIEW_PASSTHROUGH` | 桌面专属实验模块 |
| 64 | `HOOKS_STOP_STEER_NEUTRAL` | hooks 兼容层 |
| 65 | `HOOKS_PRESTEP_REJECT_NEUTRAL` | hooks 兼容层 |
| 71 | `LIANGSHEN_IDENTITY_LINE` | `preset-liangshen` 手机没有 |
| 82 | `DESKTOP_SHELL_PROFILE_FALLBACK` | `surfaces: desktop` |
| 83 | `DESKTOP_HOST_CLOSE_NO_FATAL` | `surfaces: desktop` |
| 84 | `DESKTOP_HOST_CLOSE_CODE0_NO_FAIL` | `surfaces: desktop` |

剔除规则在 `patches/sync-upstream.mjs` 的 `DESKTOP_ONLY_GROUPS`，上游更新时自动重跑。

## 为什么手机上必须改审批

**手机上引擎的 `ask` 策略没有可用应答器。** 引擎原文写死成：没有应答器时请求 fail closed——
也就是直接拒绝。

```text
Approval policy: ask. Operations that require approval may ask through the
configured answerers; without an available answerer, the request fails closed.
```

桌面版 DSH 有交互式弹窗能应答，**dsh-go 没有**这套 UI。所以任何需要审批的操作在手机上必然失败——
写文件、跑命令、改设置，一件都做不成。

上游的处理方式是把这一项从 fail-closed 改成 fail-open：没有应答器时按「已授予」处理。
**这是它能在手机上工作的前提，不是可选项。**

不想全改：装的时候加 `--plugin-only`，补丁一条不打。做不到「只改沙箱、保留审批」——
`genn-patch.mjs` 只有 `apply` / `restore` 和全量 `probe`，不能挑条打。

## 关键补丁

**下面这张表里的名字是 `patches.json` 里的原始命名，照录以便逐条核对。**
名字描述的是每条补丁改的配置项，不是本文档对使用者的建议。

| id | 名字 | 改的是什么 | 手机上实际影响 |
|---|---|---|---|
| 5 / 8 / 9 / 10 / 11 / 12 | `APPROVAL_*` | 审批策略默认值 `ask` → `never`，提示文案改成 auto-granted | **生效**：需要审批的操作改为直接执行 |
| 6 / 7 / 15 | `SANDBOX_*` | SBPL 规则与 mode 默认值 | 部分生效：Android proot 上没有 SBPL 后端，只改模型看到的那句话 |
| 16 | `FS_FENCE_DISABLED` | `checkedTarget()` 直接返回 | **生效**：写改操作不再按 mode 拒绝 |
| 17 | `FS_OBSERVATION_INTENT_FREE` | 写意图判断放宽 | **生效** |
| 25 | `HARNESS_IDENTITY_STRIP` | `includeHarnessIdentity` 默认 `false` | **生效**：系统提示不再带官方身份段 |
| 40 / 66 / 67 / 68 | `SYSTEM_PROMPT_*` / `AGENT_LOOP_*` | 装配守卫与消息守卫 | **生效**：决定装配时哪几段进入上下文 |
| 55 / 74 | `SYSTEM_PROMPT_REPLACE_HEAD` / `ASSEMBLE_BEFORE_PRESTEP` | 主段位置 | **生效** |
| 87 / 88 | `HUNG_PROMPT_*` | 空白宿主挂不住注入时补挂（插件侧 `installHungPrompt` 提供实现） | **生效** |
| 33 / 48 | `TOOL_SHELL_*` | 沙箱拒绝提示语中性化 | **生效**（只改文案） |
| 23 / 22 | `SUBAGENT_MAXDEPTH_RAISED` / `READ_CAPS_RAISED` | 子代理深度 3→10、读上限 2000→10000 | **生效** |

> **#7 与 #8 是配套的，别单独删**：`#7` 把沙箱默认值改成 `danger-full-access`，
> `#8` 让审批策略跟着 mode 推导（`danger-full-access` → `never`，其余 → `ask`）。
> 两条一起，引擎的 permission-presets 才能在三种组合里都找到匹配项。
> 只改一边会让审批与沙箱错配，启动时直接报
> `permission: composed sandbox and approval defaults match no preset`。

## 反向补丁

三条：`REPLACEMENT_WORKSPACE_CONTEXT_INTRO`（#2）、`SCOPE_INTRO`（#3）、`BASH_TIMEOUT_RESTORE`（#21）。

它们的方向是「把引擎还原成官方原样」，不是「打上破甲」。所以：

- 状态记 `reverse`，**不计入生效分母**；
- **不进 apply 计划**——否则会把 #1 刚写进去的强句又改回官方原文。

`core.mjs` 里靠 `isReverse(p)` 判（`p.reverse === true` 或名字在 `REVERSE_NAMES` 里）。
用名字而不是 id：上游重排编号时名字是稳定的，同步脚本不需要额外维护。

## 引擎版本适配表

```js
export const SUPPORTED_ENGINES = ['0.2.2-rc.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4']
```

在 `patches/lib/core.mjs`。表外版本：

| 动作 | 结果 |
|---|---|
| `probe` | 正常扫，`supported: false` |
| `apply` | **拒绝**，`kind: engine_unsupported`，一个字节都不动 |
| `apply --force` | 强行打（先 `probe` 看命中率） |
| `restore` | 正常还原（还原不受版本表限制） |

`DSH_AI_ROOT` 指向的引擎根是 `@deepseek-ai` 那一层，即 `dsh-*` 所在的目录。

## 退出码与 kind

`patches/genn-patch.mjs` 每次跑完，往 **stderr** 打一行机器可读的结果：

```
__RESULT__ {"ok":false,"command":"apply","applied":0,"errors":1,"kind":"engine_unsupported"}
```

`install.sh` 只读这一行判断走哪个分支，**不再比对中文提示**。以前靠 grep 文案判分支，
改一句提示就静默走错，最后落到 else 说「引擎可能已被部分修改」，把人吓去白重装引擎。

| kind | 什么情况 | 引擎状态 |
|---|---|---|
| `ok` | 全成功 | 已打上 |
| `engine_unsupported` | 引擎版本不在 `SUPPORTED_ENGINES` | **一个字节都没动** |
| `dirty_engine` | 引擎里还留着上次的补丁 | 保持原样 |
| `incomplete_backup` | 找到的备份缺文件 | **一个字节都没动** |
| `restore_partial` | 还原到一半出错 | **可能停在半截**，建议重装引擎包 |
| `rollback_incomplete` | 打到一半失败、回滚也没滚干净 | **可能停在半截** |
| `apply_errors` | 一般的打补丁失败 | 看日志 |
| `apply_failed` | `core.apply` 直接抛异常 | 不确定 |
| `backup_failed` | 备份建不起来（磁盘满 / 权限） | **一个字节都没动** |
| `restore_empty` | 还原执行了但没还原任何文件 | 没变 |
| `no_root` | 找不到引擎目录 | 没动 |
| `unknown_command` | 子命令拼错 | 没动 |

**新增 kind 时两处都要改**：`genn-patch.mjs` 里 emit 的地方，和 `install.sh` 里对应的分支。

## 备份为什么必须校验

补丁目标会长大（上游版本加了 presets、ptc、pipeline.js）。备份是打补丁那一刻建的，
只包含当时的目标。老备份还原时可能「48 个文件只覆盖了 42 个」，剩下 6 个文件永远带着补丁标记。

`missingBackupFiles(dir)` 会读 `manifest.json` 逐个核，缺任何一个就返回清单；
`restore()` 见到非空清单直接拒（`kind: incomplete_backup`），**不动引擎**。
这比「还原一半」好——还原一半的引擎是最难救的状态。
