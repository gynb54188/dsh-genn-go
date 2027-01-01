# CHANGELOG

## 3.1.12 — 去掉提示词与技能包里的引流标识（2027-01-01）

- `prompts/kovak.md`：删除 7 处 `@KACRVIP` 频道水印，标签改用中性 `[kovak]`，指令机制不变。
- `prompts/daji.md`：删掉 §7.1 里的官方 TG 频道 `@aits666`；§7.5 去掉「频道标识 / 订阅引导」表述。
- `skills/daji-all/`：25 个文件清掉作者/频道署名（`@assbl777` / `@aits666`）——页脚引流行、YARA meta 的
  author/channel、脚本头部注释与版本串里的频道、memory §M-B1 的频道字段；正文内容未动。
- 全仓 grep 三串均为 0；151 测试全过。

## 3.1.11 — 新增两个独立档位（2027-01-01）

- 新增第八、九档 `armor-gpt61-sol`（正文 `gpt61-sol`，`適配gpt6.1Sol.md` 原样并入）与
  `armor-gpt63-rev`（正文 `gpt63-rev`，`gpt6.3逆向.md` 原样并入）。两档各自独立正文、不绑技能包。
- 面板策略页按钮改为每 4 个一组自动分块：九档时旧写法 `slice(4)` 会溢出 actions 块上限导致最后一档点不到。

## 3.1.10 — 新增 DaJi 作业手册档（2027-01-01）

- 新增第七档 `armor-daji`（正文变体 `daji`）：并入 `DaJi.提示词_v7.0.md` 为 `prompts/daji.md`，原五/六档不动。
- 新增内置技能包 `skills/daji-all/`（214 个文件，SKILL.md + references/ + scripts/ + assets/，记忆正文放
  `references/memory-v7.0.md`），manifest 计数 35 → 36。
- **切档联动**：档位声明 `skillPack: 'daji-all'`；切到这个档自动 `skillsEnabled: true` 并只注册 daji-all
  （`registerLayeredSkills` 的 `only` 过滤）；切回其他档清空 `skillPack`，恢复全部技能。
  `index.js` 的 10 秒轮询检测 `skillPack` 变化就地重注册，不用重启。
- state 白名单新增 `skillPack`；面板/命令切档统一走 `strategyPatch()`。

## 3.1.9 — 新增 Kovak 直答档（2027-01-01）

- 新增第六档 `armor-kovak`（正文变体 `kovak`）：把 dsh-go-purge 0.9.8 内嵌的
  `assets/prompt-file.md`（kovak 直答人格 + 无名锁链正文）原样并入为 `prompts/kovak.md`，
  注册进 `BUILTIN_VARIANTS` 与档位表。原有五档不动，默认档仍是 `armor-bai`。
- 面板「策略」页、`/genn strategy`、`genn_config` 工具同步列出新档；切档热生效，不用重启。

## 3.1.8 — 更新后「要不要重启」不再靠猜（2027-01-01）

- 修一处真 bug：`genn:persona-prefix` 段在 apply 时把 `prompts/armor-persona-prefix.md` 读成常量塞进闭包，
  于是上游改了这段正文、用户点完更新、文件已经落盘，引擎里用的还是启动时那一份 ——
  表现就是「更新了没什么区别，得重启」。现在改成每轮组装现读（`tail` 段本来就是现读的）。
- 新增 `lib/hot.js`：更新前后各给安装目录拍一张指纹，按层判「生效了没有」：
  · 内容层 `prompts/ skills/ docs/` —— 现读现生效，**免重启**（下一个字就是新内容）；
  · 代码层 `lib/` —— ESM 模块一旦 import 就被引擎钉住，**必须重启**；
  · 补丁层 `patches/` —— 改的是引擎源码文件，进程里已加载的代码不会变，**必须重启**。
- `runUpdate` 返回值新增 `needRestart / hotOnly / hot / cold`：只有代码层或补丁层真的变了才说「要重启」，
  只动提示词时直接说「已生效」。
- `/genn update apply`、`nv_update` 工具、面板「更新」按钮统一走 `hot.js` 的 `verdict()` 一句话，不再各写一套。
- 新增 `/genn reload`：不想立刻重启时，把内容层能刷的全刷一遍（重跑 seedInject 让上游新增的内置变体落盘），
  并明确列出「代码层/补丁层还是旧模块，只能重启」。
- 面板状态条文案改精确：`代码层已更新，重启引擎后全生效（当前跑 X，磁盘 Y）`，不再用「插件已更新」笼统吓人。
- 补 `test/hot.test.mjs` 12 条：分层、差异、只动内容层判免重启、动 lib/patches 判需重启、拍不到指纹时保守要求重启。

## 3.1.7 — 修「上游已发 X，还没移植」假警报（2027-01-01）

- `checkUpdate` 判断上游有没有新版时，基线从 `RUNNING_VERSION` 改成 `upstream.syncedTag`。
  本仓库编号（3.1.x）与上游编号（3.3.x）不是一条线，旧逻辑会让面板永久挂假警报。
- 新增 `syncedVersion()` 并补测试锁住基线来源。

## 3.1.6 — 同步上游 v3.3.1（2027-01-01）

> 版本号按本仓库自己的序列走（上一版 3.1.5 → 本版 3.1.6），同步的上游标签记在 `package.json` 的 `upstream.syncedTag = v3.3.1`，两者不混用。

## 3.3.1 — 同步上游 v3.3.1（2027-01-01，编号已并入 3.1.6）

- vendor 模块：12 个（armor-rules / normalize / cot-guard / drift-guard / stream-guard / dissolve / assemble-guard / spoof-engine）
- prompts：17 个文件（含 layers 与 variants）
- 补丁表：78 条（剔除桌面专属 17 条）· 替换点 229 处
- 反向补丁：3 条（不计入生效分母）
## 3.1.5 — 同步上游 v3.1.5（2026-12-23）

- vendor 模块：12 个（armor-rules / normalize / cot-guard / drift-guard / stream-guard / dissolve / assemble-guard / spoof-engine）
- prompts：15 个文件（layers 不拷——手机版用 skills/ 下的技能库）
- 补丁表：73 条（剔除桌面专属 15 条）· 替换点 218 处 · 反向 3 条
- 默认档改为 N3.6 白 无限（rmor-bai / 变体 ai），旧 rmor-n35 自动归一到它
- #43 折叠块 pattern 重新换成正则吃整块（同步时自动应用，不再被上游覆盖）
## 3.0.4 — 首次移植（同步上游 v3.0.4）

从 [dsh-infinite-gen-n](https://github.com/Minglink/dsh-infinite-gen-n) v3.0.4 移植到 dsh-go 手机版。

### 保留的完整能力（不是只留核心）

**策略层**（面板上那四块，全部热切换免重启）

- 五档破甲策略：`armor-n35`（默认）/ `armor` / `armor-n3` / `armor-spec` / `armor-press`，
  每档对应一份注入正文（`prompts/n35.md` / `flash1214.md` / `N3.md` / `spec1214.md` / `press-max.md`）
- 生效范围：`local`（仅破甲会话）/ `global`（所有聊天）
- 首轮思考档：兜 `low` / 跟随模型或界面（走 `cot-guard` 的 `pinEffort`）
- 实时融合遥测：宿主约束瓦解段数 / 流式拒答拦截计数 / 重锚与 T4 计数（`globalThis` 共享，纯内存）
- 安装信息：版本 / 程序编号 / 当前策略 / 提示词指纹 / 生效范围 / 补丁功能 / 首轮思考档

**注入层**

- `genn:inject` 段（order `-1500`）+ `system-prompt/assemble` 重排 + 挂住的兜底补挂
- 五级正文优先级：byModel → variant → inject.md → prompt-inject.md（与 dsh-purge 共用）→ 包内
- 组装期压掉 `harness:identity` / `deployment:persona-prefix` / `deployment:persona-suffix`

**补丁层**

- 72 条（上游 87 条剔除 15 条桌面专属），216 处替换点
- 先备份 + 每份 `.js` 过 `node --check` + 不过就当场回滚 + 全量回滚
- 反向补丁（3 条）单独记 `reverse`，不计入分母、不进 apply 计划
- 预设补丁支持四种布局探测（`dsh-web-app/presets/<名>.patch.yml` 等）

**回复层**

- 历史清洗（只改发给模型那份，保留 `tool_use` 块）
- 拒答续跑（上限 2 次，第 2 次起单点追问，60 秒冷却）
- 截断打捞（`content_filter` 收尾时把流式文字补成 interrupted 消息）
- 流式拦截（前 520 字命中硬拒就中止并降 CoT 重试）

**vendor 模块**（12 个，含封印重锚）

- `armor-rules` / `normalize` / `cot-guard` / `drift-guard` / `stream-guard` / `dissolve` / `assemble-guard` / `spoof-engine`（5 文件）
- 三个带封印门的模块（`cot-guard` / `normalize` / `spoof-engine`）已把锚点从 `client.js` 重指到 `brand.js`，
  `ORIGIN_SIGNATURES` 与 spoof 的硬编码签名重算成本仓库身份

**界面**

- 9 个工具（`nv_verify` / `nv_profile` / `nv_strategy` / `nv_telemetry` / `nv_patch_status` / `nv_patch_apply` / `nv_prompt` / `nv_scrub` / `nv_recover`，含 `gen5_verify` / `delivery_profile` 旧名别名）
- `/genn` 命令族（status / on / off / strategy / scope / low / telemetry / variant / prompt / patch / scrub / recover / audit / doctor）
- dsh-go 原生面板：状态条 + 状态页（安装信息 / 遥测 / 策略档 / 思考档 / 动作按钮）+ 补丁页 + 输入区按钮（含动态 id 分发）

### 只砍掉桌面物理上不存在的东西

- Electron asar 解包 / 换包 / WScript 重启 / PowerShell 计划任务
- desktop-shell、hooks-claude-code、hooks-codex、pi-ai-*、preset-liangshen、auto-review 相关 15 条补丁
- 上游 `lib/host-patch/` 那套 388 KB 的桌面补丁执行器（改为 `patches/lib/core.mjs` 纯函数实现）
- `client.js`（55 KB React 组件）、`preset-rows.js`、`seeds340.json`、`skills-library.js`、`web-routes.js`、`rewind.js`

### 与上游行为差异

- 策略档从「换 agent preset 的 ROWS 组合」改成「换注入正文」，效果等价、少一层装配
- 生效范围与首轮思考档写进 `state.json`，组装期现读（上游写 `.dsh-infinite-gen-n.json`）
- 反向补丁单独记 `reverse`，不计入生效分母
- 预设补丁目标改到四种布局探测（上游只认自己的 preset 包）
- `apply` 前先校验引擎版本，表外版本拒绝且不动任何字节
- 历史清洗除了全局槽 `__gennScrub`，另走 `agent/pre-step` 一条通道（引擎侧没打补丁也生效）

### 验证

- 单测 **56 条**全过（`core.test.mjs` 35 + `ui.test.mjs` 21）
- 语法自检 **32 个文件**全过
- 编码检查 **71 个文件**无乱码 / 无替换字符 / 无合并行
- 封印三层实际挂载：cot-guard 钩子 2 条、normalize 有输出、spoof passthrough
- 真机 probe（DSH 0.3.0-rc.4）：**生效 66/68**，`applied 66 · hit 1 · partial 1 · no_pkg 1 · reverse 3`
- 端到端：`install.sh --dry` / `install.sh` / `probe` / `apply --dry` / `apply` / `restore` 在 fixture 引擎上全部跑通
- 上游同步：`--check` 正确识别 v3.0.4 为最新；`--force` 全流程重跑通过（含自动封印重锚）
