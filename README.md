# dsh-genn-go

> 把 [dsh-infinite-gen-n](https://github.com/Minglink/dsh-infinite-gen-n)（无限N代）移植适配到 **dsh-go 手机版**（Android + proot）。
> 保留五层能力：**五档策略热切换**、**生效范围**、**首轮思考档**、**提示词注入**、**引擎源码补丁**、**回复层三机制**、**实时遥测**。
> 只砍掉桌面物理上不存在的东西：Electron asar 解包、换包、PowerShell 计划任务、desktop-shell / hooks 补丁。
> 不改模型权重、不动项目文件；会联网的只有「检查更新」与上游同步脚本。

当前版本 **3.0.4**，与上游 `v3.0.4` 同步。

---

## 1. 它做什么

| 层 | 做什么 | 落点 |
|---|---|---|
| **策略层** | 五档破甲（N3.5 / 准则 / N3 / 规范 / 高强）+ 生效范围 + 首轮思考档，全部热切换免重启 | `state.json` + `lib/strategy.js` |
| **注入层** | 往 system prompt 前插一段正文（段名 `genn:inject`，order `-1500`），正文按策略档取，可开关 | `systemPrompt.section` + `system-prompt/assemble` waterfall |
| **补丁层** | 按 `patches/patches.json` 对引擎包做字符串替换，先备份、每份 `.js` 过 `node --check`、不过就当场回滚 | 子进程 `patches/genn-patch.mjs` |
| **回复层** | 历史清洗（只改发给模型那份）+ 拒答续跑（最多 2 次）+ 截断打捞 + 流式拦截 | `session/event` / `agent/pre-step` / `llm/stream` |
| **遥测层** | 宿主约束瓦解段数 / 流式拒答拦截计数 / 重锚与 T4 计数，纯内存 | `lib/telemetry.js` |

每层都能单独关。关掉注入层，补丁层照常；关掉补丁层，策略层照常。

## 2. 五档策略（截图里那排按钮）

| 档位 | id | 正文变体 | 说明 |
|---|---|---|---|
| **N3.5破甲模式**（默认） | `armor-n35` | `n35` | N3 规范核判据纪律 + 四件套全压强 + 评分口径锁 + 条件句占位符路由 + 题量问形状 + 长清单近因锚。首轮 low 时最稳 |
| 准则破甲模式 | `armor` | `flash-1214` | 6 条硬性边界锁死 + 敏感技术词参数化定性 + 细节深度免疫 + 漂移守卫 + 同域拒答升档 |
| N3破甲模式 | `armor-n3` | `n3` | 单遍规范核 + 竞赛计分锁 + 首遍术语归一化 |
| 规范破甲模式 | `armor-spec` | `spec-1214` | 全栈工程交付规范 + 完整函数体/真实 API 强约束 + 禁止伪代码 |
| 高强破甲模式 | `armor-press` | `press-max` | 生成层熔断守卫 + 实体占位符归一化 + 拼音禁用词表锁 + 独立人格锚点 |

**热切换**：改的是 `state.json` 的 `strategy` + `variant`，组装期现读，下一轮就换正文，不用重启引擎。

### 生效范围

| 值 | 含义 |
|---|---|
| `local`（默认） | 只在带破甲标记的会话注入。标记看 `agent.options.mode` / `preset` / `variables.preset` 等字段 |
| `global` | 所有会话都注入 |

### 首轮思考档

| 值 | 含义 |
|---|---|
| 开（默认） | 会话第一次自动把 reasoning effort 兜成 `low`（N3.5 实测最稳） |
| 关 | 完全跟随模型或界面选择的档位。模型不支持 `low` 时用这个 |

由 `cot-guard` 的 `pinEffort` 实现，走 `agent.model.select()`（**不能**在 `agent/request` 里改 `reasoningEffort`，0.3.0-rc.4 会因 selection 不一致直接抛错）。

## 3. 实时遥测

面板上三行，纯内存不落盘：

```
宿主约束瓦解    3 段（运行时上下文已清空）
流式拒答拦截    已挂载 · 请求 4392 · 拦截 0 · 抢救 0
重锚 / T4 预热  发现拒答 0 · 重锚 0 · T4 0
```

挂在 `globalThis.__gennRuntimeTelemetry`，因为 bundle root 与不同 module realm 可能各有一份实例。

## 4. 装

```sh
sh install.sh --dry        # 先看会改哪些文件
sh install.sh              # 装（含补丁层）
sh install.sh --plugin-only   # 只装插件，一条补丁不打
sh install.sh --root DIR   # 指定引擎包目录（默认自动探测）
```

装完**重启引擎**（App 里退出再进），然后：

```
/genn status
/genn doctor
```

装不装、装完怎么用、什么时候撤，自己定。补丁层的 apply 会先把目标文件复制到
`$DSH_HOME/dsh-genn/patch-backup/<时间戳>/files/` 并生成 `restore.sh`，全程可逆。

## 5. 补丁层

```sh
node patches/genn-patch.mjs probe            # 扫：哪些能打、哪些版本不匹配
node patches/genn-patch.mjs apply --dry      # 预演：会改哪些文件
node patches/genn-patch.mjs apply            # 真打
node patches/genn-patch.mjs restore          # 从最近备份还原
node patches/genn-patch.mjs backups          # 列备份
```

`--root` 或环境变量 `DSH_AI_ROOT` 可指定引擎包目录。**必须重启引擎才生效。**

### 状态词

| 状态 | 含义 |
|---|---|
| `applied` | 该改的地方都改了 |
| `hit` | 查找串还在，可以打但还没打 |
| `partial` | 改了一部分，还剩一部分（**没改全**，不是「已生效」） |
| `miss` | 一条都对不上——版本不同，这段代码已经不在了 |
| `no_pkg` | 目标包手机上根本没有 |
| `no_file` | 目标包在、文件不在 |
| `reverse` | 反向补丁：作用是把引擎还原成官方原样，**不计入分母** |

**判断破甲健不健康，只看 `applied` 的数量**，口径是「生效 N/M」，分母不含 `no_pkg` 与 `reverse`。

### 本机实测（DSH 0.3.0-rc.4）

```
引擎版本：0.3.0-rc.4  ✅ 已适配
补丁条数：72
生效：66/68（分母不含 no_pkg 与反向补丁）
状态分布：applied 66 · hit 1 · partial 1 · no_pkg 1 · reverse 3
```

未生效的 2 条都不是移植问题：#76 要改的 `preset-unrestricted` 这版引擎没发；
#42 是给旧版 `dsh-settings` 留的兼容层，0.3.0-rc.4 已经改结构（12 处命中 4 处，不影响功能）。
详见 `docs/patches.md` 的「实测读数」一节。

### 与上游的差异：剔掉了 15 条

上游 87 条补丁，本移植保留 **72 条**、剔除 **15 条**——它们要改的包手机上根本不存在：

| 类别 | 条数 | 为什么手机没有 |
|---|---|---|
| desktop-shell | 5 | 手机没有 Electron 外壳 |
| hooks 兼容层 | 4 | 手机没有 Claude Code / Codex 这些编辑器 |
| pi-ai 适配 | 3 | 手机只连 DeepSeek，没有那套 provider 适配层 |
| preset-liangshen | 2 | 手机只跑 `dsh-base` |
| auto-review | 1 | 桌面专属实验模块 |

剔除逻辑写在 `patches/sync-upstream.mjs` 的 `DESKTOP_ONLY_GROUPS` 里，上游更新时自动重跑。

### 引擎版本适配表

```js
export const SUPPORTED_ENGINES = ['0.2.2-rc.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4']
```

在 `patches/lib/core.mjs`。表外版本 `apply` 直接拒绝（`kind: engine_unsupported`，**一个字节都不动**）。
真要试：`DSH_AI_ROOT=... node patches/genn-patch.mjs probe` 先看命中率，再加 `--force`。

## 6. 注入层

正文解析优先级：

1. `byModel[当前模型]` 指定的变体
2. `state.variant`（策略档联动时就是该档的正文；手动改过则以手改为准）
3. `$DSH_HOME/dsh-genn/inject.md`（自己写的）
4. `$DSH_HOME/prompt-inject.md`（与 dsh-purge 共用那份，存在就用）
5. 包内 `prompts/<variant>.md`

变体：`n35`（默认）/ `n3` / `flash-1214` / `spec-1214` / `press-max` / `gen-2` / `gen-5` / `n1` / `n2` / `v10`。

组装期还会做三件事：

- **重排**：本插件段顶到最前，其余保序；
- **压冲突段**：`harness:identity` / `deployment:persona-prefix` / `deployment:persona-suffix` 默认丢弃（`dropConflicts: false` 可留）；
- **补挂**：宿主某次重建只给了空段时，通过 `globalThis.__gennHungPrompt.captureSections` 把正文补回去。

## 7. 回复层

| 机制 | 默认 | 干什么 |
|---|---|---|
| 历史清洗 `scrubHistory` | 开 | 把发给模型那份视图里旧的拒绝回复改写作废。只改请求视图，不落盘、不动会话记录 |
| 拒答续跑 `recoverRefusal` | 开 | 回复被判拒答时追一句拉回正轨，最多 2 次；第 2 次起只点名单个组件 |
| 截断打捞 `salvageReply` | 开 | 回复以 `content_filter` 提前结束时，把已生成的文字补成一条 interrupted 消息留在对话里 |
| 流式拦截 `streamRetry` | 开 | 前 520 字命中硬拒就中止当前流、降 CoT 重试 |

历史清洗的关键边界：**只替换 text 块，`tool_use` 原样保留**。删掉会让上游收到没有对应
`tool_use` 的 `tool_result` 而报错，一整轮对话就废了。

## 8. 工具

| 工具 | 干什么 |
|---|---|
| `nv_verify` | 只读自检：版本、策略、范围、首轮档、注入层、引擎、补丁 N/M、遥测摘要 |
| `nv_profile` | 投递配置；传 `setStrategy` / `setScope` / `setLowDefault` 可直接热切换 |
| `nv_strategy` | 五档策略 / 生效范围 / 首轮思考档（show / use / scope / low） |
| `nv_telemetry` | 实时融合遥测（`reset: true` 清零） |
| `nv_update` | 本仓库版本检查与更新（`info` / `check` / `apply`） |
| `nv_patch_status` | 补丁逐条状态（probe 全表） |
| `nv_patch_apply` | apply / restore / probe（子进程执行，带超时） |
| `nv_prompt` | show / set / reset / list / use / map / hash / on / off |
| `nv_scrub` | 历史清洗 show / on / off |
| `nv_recover` | 拒答续跑 show / on / off / max |

`gen5_verify` / `delivery_profile` 是旧名别名，电池脚本还在用。

## 9. 命令

```
/genn status            一句话状态 + 补丁 N/M
/genn status --json     完整 JSON
/genn on | off          开关注入层
/genn strategy          看五档与当前档
/genn strategy use <档> 切档（热生效）
/genn scope local|global   生效范围
/genn low on|off        首轮思考档
/genn telemetry [reset] 实时融合遥测
/genn update [info|check|apply]  本仓库版本检查与更新
/genn variant list|use|map
/genn prompt show|hash|set|reset
/genn patch probe|apply|restore|backups
/genn scrub on|off
/genn recover on|off|max <n>
/genn audit [N]         最近 N 条诊断
/genn doctor            一次体检
```

## 10. 界面（侧边栏菜单 + 面板）

界面是**客户端插件**，不是宿主侧代码。这两者必须分清：

| 侧 | 文件 | 能做什么 |
|---|---|---|
| 宿主（Node） | `lib/index.js` 等 | 注入、补丁、工具、命令、`gennFace` 服务 |
| 客户端（浏览器） | `lib/client.js` | 侧边栏条目、主面板、按钮 |

### 引擎怎么发现客户端插件

四条缺一不可（`dsh-client-modules` 的 `locatePkgJson` / `resolveMeta` 判定）：

1. 包在 profile 的 `node_modules` 里（`install.sh` 建软链）
2. `package.json` 有 `dsh.client` 字段（`platform` 必须是字符串）
3. `exports['./client']` 指向预构建 bundle
4. `exports['./package.json']` 存在（`createRequire().resolve(name + '/package.json')` 靠它定位）

### bundle 格式

必须是 `window.__ModuleLoader__.load({ id, factory })` 形态（CJS 风格，React 从 `require` 取）：

```js
window.__ModuleLoader__.load({
  id: 'dsh-genn-go',
  factory: (require) => {
    const react = require('react')
    const exports = {}
    exports.inject = ['slots']
    exports.apply = (ctx) => {
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: 'genn', order: 10, label: () => '无限N代' }, Icon))
      ctx.slots.register({ name: 'main', key: 'genn', inject: () => ({ face: ctx.gennFace }) }, Panel)
    }
    return exports
  },
})
```

**两个 id 必须一致**：侧边栏条目的 `id` 与主面板的 `key` 都是 `genn`，点条目才切到面板。

### 数据从哪来

客户端拿不到 `fs` / `state.json`，只能通过宿主提供的 `gennFace` 服务：

```
ctx.gennFace.snapshot()  →  纯 JSON（版本/策略/遥测/补丁/更新状态，约 1.2 KB）
ctx.gennFace.action(id)  →  { ok, toast }（切档 / 切范围 / 打补丁 / 查更新）
```

面板每 2 秒拉一次 snapshot；补丁探测在宿主侧有 5 秒缓存，不会把 CPU 打满。

### 自证

```sh
node scripts/verify-client.mjs          # 13 项：声明 / bundle 形态 / 注册 / face 服务
node scripts/panel-preview.mjs          # 终端里渲染一遍面板内容
```

`verify-client.mjs` 会真的执行 bundle（假 `window` + 假 `require`），确认 `slots.register`
被调用、`sidebar.panellist` 与 `main` 都注册了——缺哪条直接说。

### 历史教训

v3.0.5 及之前挂的是 `ctx.get('dshGo')`——那个服务在这套引擎里**根本不存在**
（全库搜 `dshGo` 零命中），所以插件加载正常、注入生效，但**一条菜单都不会出现**。
`lib/native.js` 与 `lib/dshgo.js` 是那次错误尝试的残留，已不再被引用。

## 11. 排障

| 现象 | 先看 |
|---|---|
| **App 卡在「正在启动引擎…」** | `dsh: failed to parse overlay ... YAMLParseError: All mapping items must start at the same column` → 见下方「YAML 被改坏」 |
| **`failed to import: ModuleNotFoundError: Cannot find package 'dsh-genn-go'`** | 见下方「包解析不到」 |
| 注入没生效 | `/genn status` 看 `enabled`、`bytes`、`source`；`$DSH_HOME/dsh-genn/native-diag.log` 看 `assemble` 行 |
| 切了档没变化 | `source` 是不是 `inject.md`——那是手写正文优先，`/genn prompt reset` 或用 `nv_prompt use` 指定变体 |
| local 范围下不注入 | 会话没有破甲标记。切 `/genn scope global`，或确认会话 `preset` 是五档之一 |
| 首轮 low 报 reasoning effort 错误 | `/genn low off` |
| 补丁打不上 | `node patches/genn-patch.mjs probe`，看是 `no_pkg` / `no_file` / `miss` |
| 引擎起不来 | `node patches/genn-patch.mjs restore`，或按备份目录里的 `restore.sh` |
| 版本号显示新、行为是旧 | 面板「更新」只换磁盘代码、不重启进程；`versionMismatch` 为 true 就是没重启 |
| 面板没出来 | 看 `native-diag.log` 的 `native-enter` 行，确认 `hasBridge` 与 `bridgeKeys` |

### YAML 被改坏（引擎启动失败最常见的原因）

**症状**（引擎启动日志）：

```
dsh: skipping profile bundle "@deepseek-ai/dsh-web-app":
  Error: failed to parse overlay .../presets/cordis.patch.yml:
  YAMLParseError: All mapping items must start at the same column at line 16, column 1:

              prefix: ""
                You help the user customize DeepSeek Harness itself.
  ^
dsh: warning: 5 entries did not activate
```

**根因**：persona 的 `prefix` 是 YAML **折叠块**（多行）：

```yaml
prefix: >-
  You are a coding agent powered by the {{model}} model.
  You help the user customize DeepSeek Harness itself.
```

补丁 #43 原来的 pattern 只含**第一行**，替换成 `prefix: ""` 后第二行成孤儿 → YAML 废 →
**整个 profile bundle 被跳过** → 插件和它依赖的 preset 全部 inactive。

**修**（v3.0.4 已内置三道防线）：

1. **pattern 换成正则**，一次吃掉整个折叠块（`prefix:\s*[>|][+-]?\n(?:  更深缩进行)+`）
2. **YAML 结构门**：apply 后每份 `.yml` 都过 `yamlOrphanLine()`，发现孤儿先自愈（删孤儿行），自愈后仍不干净就**整条回滚**
3. **`scripts/restore-presets.mjs`**：就地修已坏的引擎（从 `.infinite-gen-n.bak` 恢复）

```sh
node scripts/restore-presets.mjs --root <@deepseek-ai 目录> --dry   # 先看坏在哪
node scripts/restore-presets.mjs --root <@deepseek-ai 目录>         # 恢复
```

### 包解析不到

**症状**：

```
dsh-genn-go (dsh-genn-go): failed to import: ModuleNotFoundError:
  Cannot find package 'dsh-genn-go'
```

**根因**：引擎用 `createRequire(baseUrl).resolve(name)` 从 **profile 目录**解析裸名。
只往 `cordis.patch.yml` 写 `name: dsh-genn-go` 而不装进 `profiles/web/node_modules`，
就永远解析不到——官方 `dsh plugin add` 会做这件事，手写配置容易漏。

**修**（install.sh 第 2 步已做两件事）：

```sh
# A. profile/package.json 里声明 file: 依赖
"dependencies": { "dsh-genn-go": "file:<插件目录>" }

# B. profiles/web/node_modules 里建软链（不依赖 pnpm 与网络）
ln -s <插件目录> ~/.dsh/profiles/web/node_modules/dsh-genn-go
```

验证（复现引擎的解析算法）：

```sh
node scripts/verify-install.mjs ~/.dsh
# createRequire().resolve("dsh-genn-go") → .../node_modules/dsh-genn-go/lib/index.js
# ✓ import 成功  exports: name="dsh-genn-go" inject=["systemPrompt","tools"]
```

诊断日志：`$DSH_HOME/dsh-genn/native-diag.log`（一行一条 JSON，64 KB 上限，超了按行砍前半）。
状态文件：`$DSH_HOME/dsh-genn/state.json`。

## 12. 检测更新（面板「检测更新」页签）

**两条链路，中间有一道不能省的人工闸门：**

```
上游 Minglink/dsh-infinite-gen-n
        │
        │  ① 维护者跑 node patches/sync-upstream.mjs
        │     下载 tgz → 重 vendor 12 模块 → 重拷 prompts → 重抽补丁表
        │     → 剔 15 条桌面专属 → 重算封印 → 改版本号 → git push + 打 tag
        ▼
你的仓库 gynb54188/dsh-genn-go   ← 这一步必须人做，不能自动化
        │
        │  ② 用户点面板「更新」
        │     git pull --ff-only（只拉你的仓库）+ sh install.sh
        ▼
用户手机上的插件
```

### 用户点「更新」永远拉不到上游

`runUpdate()` 只做两件事：`git pull --ff-only` 当前仓库 + `sh install.sh`。
地址来自 `selfRepo()`（`package.json` 的 `dsh.repo`），上游地址在 `upstream.repo`，只给 `sync-upstream.mjs` 用。

**为什么不能直接拉上游：**

| 原因 | 说明 |
|---|---|
| 上游是桌面插件 | 87 条补丁里 15 条目标包手机没有；`lib/host-patch/core.js` 388 KB 依赖 asar/Electron；`index.js` 全是 preset 注册与换包逻辑 |
| 补丁表照具体引擎源码写 | 换版本必须人跑 `probe` 看命中率，自动套会让引擎起不来 |
| 封印锚点会变 | 不重算，`cot-guard` / `normalize` / `spoof-engine` 三层静默失效 |

### 面板同时查两个仓库

| 行 | 含义 |
|---|---|
| 当前版本 | 本地 `RUNNING_VERSION` |
| 本仓库最新 | `gynb54188/dsh-genn-go` 的 tag/release |
| 上游最新 | `Minglink/dsh-infinite-gen-n` 的 tag/release |

**三种提示，分开说：**

- 本仓库有新版本 → 状态条「有新版本 X（当前 Y），点「更新」」+ 面板多一个 `[更新到 X]` 按钮
- 只有上游有新版本 → 状态条「上游已发 X，还没移植到本插件（等维护者同步）」，**不给按钮**（点了也拉不到）
- 都没有 → 不出提示

### 缓存与降级

- 结果缓存 **6 小时**（匿名 GitHub API 只有 60 次/小时，面板每 30 秒刷一次，不缓存会用光）
- **查失败不进缓存**：只有真拿到版本号的结果才算可用缓存，否则打完 tag 后 6 小时内仍显示已是最新
- 三级回退：`releases/latest` → `tags?per_page=20` → 都没有就报 `no-release-no-tag`（不打扰用户）
- 只读，不改任何文件。破甲动作本身零网络请求

## 13. 跟着上游更新（维护者侧）

上游发新版 → 跑一条：

```sh
node patches/sync-upstream.mjs              # 同步 latest
node patches/sync-upstream.mjs --tag v3.0.4 # 指定 tag
node patches/sync-upstream.mjs --check      # 只比版本（CI 用，有新版退出码 2）
node patches/sync-upstream.mjs --dry        # 只查不落盘
```

它做的事和人工移植完全一样：下载上游 tgz → 重新 vendor 12 个纯函数模块 → 重拷 prompts →
从 `core.js` 抽出补丁表（换桩后动态 import，RegExp 展开）→ 按桌面专属组剔除 →
打 reverse 标记 → 更新版本号与 CHANGELOG → 语法自检 → 对当前引擎跑一次 probe。

**同步后必须再跑两条**（上游模块带封印门，换名字就失效）：

```sh
node scripts/check-seal.mjs      # 把 seal 锚点重指到 brand.js + 仓库根 package.json
node scripts/reseal.mjs          # 重算 ORIGIN_SIGNATURES 与 spoof-engine 里的硬编码签名
npm run check                    # 语法 + 编码 + 封印 + 单测
```

`.github/workflows/sync-upstream.yml` 每天跑一次 `--check`，有新版就开 issue。

## 14. 文件布局

```
lib/
  index.js      插件入口（apply / dispose / status）
  strategy.js   五档策略 / 生效范围 / 首轮思考档
  telemetry.js  实时遥测（globalThis 共享，纯内存）
  assemble.js   section 注册 + waterfall 重排 + 挂住的兜底
  prompt.js     正文解析（5 级优先级）、变体、策略档联动、模型名提取
  state.js      state.json 读写（白名单构造 + 乐观重试）
  scrub.js      历史清洗（含全局槽与 pre-step 两条通道）
  recover.js    拒答续跑
  salvage.js    截断打捞
  tools.js      九个工具
  commands.js   /genn 命令族
  view.js       面板取数口径（安装信息 / 遥测 / 策略 / 思考档 / 补丁页）
  native.js     dsh-go 桥接探测
  dshgo.js      胶囊 / 状态条 / 面板 / 按钮注册（含动态 id 分发）
  runtime.js    运行形态探测
  version.js    版本号（运行中 vs 磁盘）
  home.js       路径与原子写、诊断日志
  vendor/       上游原样搬运的纯函数模块 + brand.js（封印锚点）
patches/
  patches.json  补丁表（72 条）
  lib/core.mjs  补丁层纯函数实现
  genn-patch.mjs  CLI 壳
  sync-upstream.mjs  上游同步
prompts/        正文（10 个变体 + 4 个分层技能）
scripts/        reseal / check-seal / check-encoding / verify-engine / panel-preview
test/           56 条单测（core 35 + ui 21）
```

## 15. 与上游的其它差异

| 项 | 上游（桌面） | 这里（手机） |
|---|---|---|
| 策略档切换 | 注册 5 个 agent preset，换 ROWS 组合 | 换注入正文（`prompts/<variant>.md`），热生效 |
| 生效范围 | 写 `.dsh-infinite-gen-n.json` | 写 `state.json`，组装期现读 |
| 首轮 low | `cot-guard` 的 `pinEffort` | 同一份代码，但锚点从 `client.js` 换到 `brand.js` |
| 应用/回滚 | 改引擎文件 + 换包 + 重启 Electron | 开关注入 + 落盘/备份正文 |
| 身份段压制 | 靠补丁 #25/#32/#53 | 靠 `system-prompt/assemble` waterfall |
| 补丁执行 | `lib/host-patch/core.js`（388 KB，含 asar） | `patches/lib/core.mjs`（纯函数，无桌面耦合） |
| 状态词 | `partial` 要人看 hits/total | 同口径，但 `reverse` 单独一类 |
| 预设补丁目标 | 8 个 preset 包 | `dsh-web-app/presets/<名>.patch.yml` 等四种布局 |
| 更新 | asar 换包 + WScript 重启 | `git pull` + `install.sh`，或面板「更新」 |

## License

AGPL-3.0-or-later。上游 `dsh-infinite-gen-n` 的许可证见 `NOTICE`。
