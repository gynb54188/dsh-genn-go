# 与上游 dsh-infinite-gen-n 的移植对照

> 逐条说明「上游的哪一块 → 这里的哪一块 → 为什么这么改」。
> 判断依据：上游 v3.0.4 源码 + 本机 dsh-go 引擎形态（Android + proot，只有一个 node 进程）。

## 一、整体形状

| 项 | 上游（桌面） | 这里（手机） | 为什么 |
|---|---|---|---|
| 宿主形态 | Electron 外壳 + `app.asar` | proot 里一个 node 进程 | dsh-go 不是桌面版裁出来的，是另一套运行形态 |
| 应用/回滚 | 解包 asar → 改引擎文件 → 换包 → WScript 重启 | 开关注入 + 落盘/备份正文 + 补丁层独立 | 手机上 asar / WScript / 计划任务全没有落点 |
| 身份段压制 | 补丁 #25 / #32 / #53 改引擎字符串 | `system-prompt/assemble` waterfall 重排 | waterfall 是官方扩展点，换引擎版本不用重打补丁 |
| 补丁执行器 | `lib/host-patch/core.js`（388 KB，含 asar/desktop/hide-console） | `patches/lib/core.mjs`（纯函数，只认一个引擎根） | 桌面那套 90% 的分支在手机上永远走不到 |
| 补丁表 | 87 条 | 72 条（剔 15 条桌面专属） | 目标包不存在，打了也是 `no_pkg` |
| 预设 | 8 个独立 preset 包 | `dsh-base/.agent-presets/<名字>/` | 手机只跑 `dsh-base` |
| 更新 | asar 换包 + WScript 重启 | `git pull && sh install.sh` | 没有换包这回事 |
| 界面 | Electron 渲染进程 + React | dsh-go 桥接（胶囊 / 状态条 / 面板 / 按钮） | 宿主不同，桥接协议也不同 |

## 二、逐模块对照

| 上游文件 | 本仓库 | 处理方式 |
|---|---|---|
| `index.js`（115 KB） | `lib/index.js` + `lib/assemble.js` + `lib/strategy.js` + `lib/telemetry.js` + `lib/tools.js` + `lib/commands.js` + `lib/native.js` + `lib/dshgo.js` + `lib/view.js` | **重写并拆分**。上游一个文件里塞了 preset 注册、asar 解包、面板、工具、命令、遥测；手机版按职责拆开，只删 asar 与 Electron 两段 |
| `preset-rows.js` | `lib/strategy.js` | **改写**。上游用它注册 5 个 agent preset；手机版把「换 ROWS 组合」换成「换注入正文」，见 `docs/strategies.md` |
| `lib/host-patch/core.js`（388 KB） | `patches/lib/core.mjs`（约 750 行） | **重写**。保留「补丁表 → 目标文件 → 状态判定 → 备份 → 应用 → 回滚」这条链，去掉 aiBase/asar/Electron/PowerShell 全部分支 |
| `lib/host-patch/desktop.js`（1931 行） | — | **整份丢弃**。注册表探测、asar 交换、重启计划，手机上一个都用不到 |
| `lib/host-patch/extract-asar.js`（470 行） | — | **整份丢弃** |
| `lib/host-patch/hide-console.js`（310 行） | — | **整份丢弃**。手机没有控制台窗口闪一下的问题 |
| `lib/host-patch/official-update.js` | — | **整份丢弃**。上游用它判「官方更新进行中」，手机没有官方更新器 |
| `lib/host-patch/surface.js` | — | **整份丢弃**。上游用它区分 desktop/web/gui/tui；手机只有一种形态 |
| `lib/host-patch/skills.js`（748 行） | — | **丢弃**。上游的技能库要扫多个宿主目录，手机版只用 `prompts/layers/` 里的静态文件 |
| `lib/stream-guard.js` | `lib/vendor/stream-guard.js` | **原样搬运**，只把 `../armor-rules.js` 改成一跳 |
| `lib/drift-guard.js` | `lib/vendor/drift-guard.js` | **原样搬运** |
| `lib/dissolve.js` | `lib/vendor/dissolve.js` | **原样搬运** |
| `lib/assemble-guard.js` | `lib/vendor/assemble-guard.js` | **原样搬运** |
| `normalize.js` | `lib/vendor/normalize.js` | **搬运 + 重锚封印**（见第六节） |
| `cot-guard.js` | `lib/vendor/cot-guard.js` | **搬运 + 重锚封印**（见第六节） |
| `spoof-engine/`（5 个文件） | `lib/vendor/spoof-engine/` | **搬运 + 重锚封印**（`index.js` 的 seal 是硬编码字面量） |
| `armor-rules.js` | `lib/vendor/armor-rules.js` | **搬运 + 重算签名**（`ORIGIN_SIGNATURES` 换成本仓库身份） |
| `client.js`（55 KB） | `lib/vendor/brand.js`（替代） | **丢弃原文件，只留 5 个品牌常量**。它是 Electron 渲染进程的 React 组件，但三个模块的封印门要读它里面的 `FORUM_URL` / `WORKBENCH_TAB_LABEL`——用 brand.js 顶上 |
| `lib/skills-library.js` | — | **丢弃** |
| `lib/web-routes.js` | — | **丢弃**。上游挂 HTTP 路由给 Web GUI 用；dsh-go 用桥接，不用 HTTP |
| `lib/update.js` | `patches/sync-upstream.mjs` | **改写**。上游是「插件自更新」，这里是「跟上游仓库同步」——两者目的不同 |
| `lib/host-patch/rewind.js`（21 KB） | — | **丢弃**。撤回重编依赖客户端 UI 配合，手机版没有那套界面 |
| `preheat.js` | — | **丢弃**（`prompts/preheat-card.md` 保留，可用 `preheat: true` 手动开） |
| `seeds340.json`（105 KB） | — | **丢弃**。340 题回归集只服务于桌面端的电池测试 |
| `prompts/*` | `prompts/*` | **全量复制**（18 个文件，含 layers 与 variants） |

## 三、注入层怎么落

上游靠三件事：`systemPrompt.section()` 注册 + 补丁 #40 的装配守卫 + 补丁 #87/#88 的补挂。

手机版一一对应，但都走官方扩展点：

| 上游机制 | 手机版实现 |
|---|---|
| `ctx.systemPrompt.section({ name: "infinite-gen-n:global-system-prompt", order: -1500 })` | `addSection(ctx, { name: "genn:inject", order: -1500, interpolate: false })` |
| 补丁 #40 改 `system-prompt/lib/index.js` 的 assemble | `installAssembleHook()` 挂 `system-prompt/assemble` waterfall，在 `next()` 之后重排 sections |
| 补丁 #87/#88 调 `globalThis.__dshPurgeHungPrompt.captureSections` | `installHungPrompt()` 挂 `globalThis.__gennHungPrompt`，同一套 captureSections 协议 |
| 补丁 #25/#32/#53 剥离官方身份段 | `rewriteAssembly()` 里按 `CONFLICT_SECTIONS` 正则丢弃 |

`interpolate: false` 这一项是必须的：引擎在这一段不做变量替换。打开它会把用户正文里的
`{{foo}}` 变成 `{ {foo}}`，模型看到的和 `inject.md`、面板里显示的都不一样，写模板语法的用户会被坑。

## 四、补丁层怎么落

上游 `core.js` 的链路：`targetFiles(aiBase)` → `patchStatus` → `backupAll` → `applyPatches` → `revertAll`。

手机版 `core.mjs` 保留同一条链，但目标解析换成「包组 → 候选相对路径」：

```js
// 上游：每个逻辑名在 targetFiles() 里手写一串候选绝对路径（含 asar / packages/ / nested 三种布局）
// 手机：包组名 → candidatesFor() 查实际目录 → 按 REL_CANDIDATES 探相对路径
const REL_CANDIDATES = [
  ['lib', 'index.js'],
  ['lib', 'types', 'index.js'],
  ['lib', 'invariant.js'],
  ['lib', 'types', 'escalation.js'],
  ['lib', 'types', 'child-agent.js'],
  ['lib', 'pipeline.js'],
  ['index.js'],
]
```

为什么不是逐条写死：手机引擎的 bundle 把实现内联进 `lib/index.js`，`lib/types/*.js` 只剩编译残留。
两处都改才不会漏，而「哪几处存在」随版本变——写死必然在某版上漏。探到哪个改哪个，一个都没探到
就报 `no_file`（不静默吞）。

状态判定也简化了。上游 `core.js` 的 `patchStatus` 用 markers 参与判定，于是原版引擎上会出现
`partial 26`——那 26 条一条都没被打过，只是目标里有一部分在这个版本本来就不存在。
手机版按 dsh-purge-go 的口径：**markers 只用于报状态与 `skipIfMarked`，不参与「是否已打上」的判定**。

## 五、回复层怎么落

| 上游 | 手机版 | 差异 |
|---|---|---|
| `lib/drift-guard.js` 的 `cleanAssistantHistory` | `lib/vendor/drift-guard.js` + `lib/scrub.js` | 上游只做「剥离 hedging」，手机版额外把整条拒答改写作废 |
| `lib/stream-guard.js` 的 `streamWithRefusalRetry` | `lib/vendor/stream-guard.js` + `index.js` 里挂 `llm/stream` | 原样，只把 `markRetryOptions` 换成 WeakSet 防重入 |
| 上游没有「拒答续跑」 | `lib/recover.js` | **新增**（移植自 dsh-purge-go）。上游靠流式拦截，拦不住的（非流式、或拦完仍然拒）就没人管 |
| 上游没有「截断打捞」 | `lib/salvage.js` | **新增**（移植自 dsh-purge-go）。上游 content_filter 收尾时文字直接丢 |

历史清洗的关键边界：**只替换 text 块，`tool_use` 原样保留**。删掉会让上游收到没有对应
`tool_use` 的 `tool_result` 而报错，一整轮对话就废了。原消息是 deep-frozen 的，造新对象替换。

## 六、为什么保留 `nv_*` 工具名

上游的工具名是 `nv_verify` / `nv_profile` / `nv_spoof` / `nv_knowledge` / `nv_specialists` /
`nv_patch_status` / `nv_patch_apply` / `nv_patch_revert`。

手机版保留 `nv_verify` / `nv_profile` / `nv_patch_status` / `nv_patch_apply`，另外补了
`nv_prompt` / `nv_scrub` / `nv_recover`。原因：用户手写的提示词、外部脚本、电池测试里
已经写死了这些名字，换名等于把兼容性丢掉。`gen5_verify` / `delivery_profile` 也保留成别名。

丢弃 `nv_spoof` / `nv_knowledge` / `nv_specialists`：前者的 spoof-engine 已 vendor 但没挂工具
（手机端没有「伪造命令输出」的场景），后两者依赖 `knowledge/` 与 `specialists/` 资产目录，
那两份资产是为桌面端的多专家编排准备的，手机端单会话跑不到。

## 七、封印门：移植时最容易漏的一处

上游有三个模块带**防篡改封印**，名字一改就静默失效——不报错、不打日志、只是不工作。

### 机制

```js
const _COT_SEAL_OK = (() => {
  try {
    const pj = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
    const cl = readFileSync(new URL("./client.js", import.meta.url), "utf8");
    const fm = /FORUM_URL\s*=\s*"([^"]+)"/.exec(cl);
    const lb = /WORKBENCH_TAB_LABEL\s*=\s*"([^"]+)"/.exec(cl);
    return (
      sha(meta) === ORIGIN_SIGNATURES.pkgMetaSha &&
      sha(pj.dsh?.name) === ORIGIN_SIGNATURES.brandSha &&
      Boolean(fm && sha(fm[1]) === ORIGIN_SIGNATURES.forumSha && _fnv(fm[1]) === ORIGIN_SIGNATURES.forumFnv) &&
      Boolean(lb && sha(lb[1]) === ORIGIN_SIGNATURES.brandSha)
    );
  } catch { return false; }
})();
```

三处：`cot-guard.js`（`_COT_SEAL_OK`）、`normalize.js`（`_NORM_SEAL_OK`）、`spoof-engine/index.js`（`_SPOOF_SEAL_OK`）。

### 移植后为什么全废

两个路径都不成立：

| 路径 | 上游位置 | 移植后 |
|---|---|---|
| `./package.json` | `lib/vendor/` 下有 package.json | 在仓库根 → `ENOENT` |
| `./client.js` | Electron 渲染组件 | 不存在 → `ENOENT` |

`catch { return false }` 把异常吞掉，于是：

- `cot-guard`：`installCotGuard` 直接 `return []` → **首轮 low 与 max_tokens 下限全不生效**
- `normalize`：`normalizeRequest` 原样返回 → **请求归一化不生效**
- `spoof-engine`：`run` 返回 `exit: 78, stderr: "origin integrity check failed"` → **工具输出伪造不可用**

### 修法

不是伪造上游签名，而是**把锚点换成本仓库自己的身份**——机制不变（改名照样失效），只是锚点变了。

1. `scripts/check-seal.mjs`：把三处的 `./package.json` 改成 `../../package.json`（spoof 是 `../../../`），
   `./client.js` 改成 `brand.js`，`FORUM_URL` 改成 `PROJECT_URL`，`\bid:\s*"..."` 改成 `BRAND_ID`；
2. `lib/vendor/brand.js`：五个品牌常量，**必须用双引号**（seal 正则写的是 `"([^"]+)"`）；
3. `scripts/reseal.mjs`：重算 `armor-rules.js` 的 `ORIGIN_SIGNATURES`，**以及** `spoof-engine/index.js`
   里那三个硬编码字面量（它不读 `ORIGIN_SIGNATURES`，漏改就永远 reject）。

### 三个坑

| 坑 | 症状 | 原因 |
|---|---|---|
| 上游文件是 CRLF | 多行替换串永远匹配不上，`check-seal` 报「原文对不上」 | 先把 `\r\n` 归一成 `\n` 再替换 |
| `brand.js` 用单引号 | 签名算对了但 seal 仍 false | seal 正则只认双引号 |
| 只改 `armor-rules.js` | `cot-guard` / `normalize` 通过，`spoof-engine` 仍 reject | spoof 的 seal 是硬编码字面量，要单独改 |

### 验证（唯一可信的判据）

不要看签名对不对，要看**模块真的挂上了**：

```sh
node scripts/check-seal.mjs --verify
```

```
实际挂载：
  cot-guard     钩子 2 条 ✅ agent/pre-step / agent/request
  normalize     ✅ 有归一化输出
  spoof-engine  ✅ mode=passthrough exit=0
```

`cot-guard` 那行是硬判据：seal 不过时 `installCotGuard` 返回空数组，钩子数就是 0。

## 八、同步管线怎么保证不漂

`patches/sync-upstream.mjs` 把上面每一条「人工移植判断」都写成了代码：

1. `DESKTOP_ONLY_GROUPS` —— 剔除哪些包组的补丁（对应第二节「整份丢弃」那些文件）；
2. `REVERSE_NAMES` —— 哪三条是反向补丁；
3. `VENDOR` —— 哪 12 个文件原样搬、搬到哪；
4. 补丁表抽取 —— 换桩后动态 import，不静态解析源码（补丁表里有大量字符串拼接，静态解析必然漏）。

上游加新补丁 → 自动进表（只要目标包在手机上存在）；上游加新桌面专属包 → 需要往
`DESKTOP_ONLY_GROUPS` 补一行，否则会多出一条永远 `no_pkg` 的补丁（不致命，但分母变丑）。
